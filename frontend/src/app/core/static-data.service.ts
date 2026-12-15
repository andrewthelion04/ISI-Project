import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { LonLat } from './geo';

export interface StopInfo {
  stopId: string;
  name: string;
  position: LonLat;
  /** Short names of the tracked lines that stop here ("69", "97"). */
  lines: string[];
}

/** One direction of a line: its stops in travel order and the segments between them (WGS84). */
export interface DirectionChain {
  routeId: string;
  directionId: number;
  stopIds: string[];
  /**
   * Segment i goes from stopIds[fromIndex] to stopIds[fromIndex + 1]. Usually fromIndex = i, but the
   * ETL skips segments whose stop is off the shape, so a chain can have gaps.
   */
  segments: { fromIndex: number; path: LonLat[] }[];
}

export interface RouteInfo {
  routeId: string;
  shortName: string;
  routeType: number;
  /** direction_id -> headsign (terminus) */
  headsigns: Map<number, string>;
}

interface GeoJsonCollection<P, C> {
  features: { properties: P; geometry: { coordinates: C } }[];
}

/**
 * Static network data from the ETL GeoJSON in /data (frontend/public/data, `gtfs_to_geojson.py --publish`):
 * the same files as the map layers, read without ArcGIS so pages without a map can use them.
 */
@Injectable({ providedIn: 'root' })
export class StaticDataService {
  private http = inject(HttpClient);
  private stopsPromise: Promise<Map<string, StopInfo>> | null = null;
  private chainsPromise: Promise<DirectionChain[]> | null = null;
  private routesPromise: Promise<Map<string, RouteInfo>> | null = null;

  /** Tracked lines by route_id (routes.geojson has one feature per direction). */
  routes(): Promise<Map<string, RouteInfo>> {
    this.routesPromise ??= firstValueFrom(
      this.http.get<
        GeoJsonCollection<{ route_id: string; short_name: string; route_type: number; direction_id: number; headsign?: string }, unknown>
      >(dataUrl('routes.geojson')),
    ).then((fc) => {
      const routes = new Map<string, RouteInfo>();
      for (const { properties: p } of fc.features) {
        const id = String(p.route_id);
        const route = routes.get(id) ?? { routeId: id, shortName: String(p.short_name), routeType: Number(p.route_type), headsigns: new Map() };
        if (p.headsign) route.headsigns.set(Number(p.direction_id), p.headsign);
        routes.set(id, route);
      }
      return routes;
    });
    this.routesPromise.catch(() => (this.routesPromise = null));
    return this.routesPromise;
  }

  stops(): Promise<Map<string, StopInfo>> {
    this.stopsPromise ??= firstValueFrom(
      this.http.get<GeoJsonCollection<{ stop_id: string; name: string; routes: string }, number[]>>(dataUrl('stops.geojson')),
    ).then((fc) => {
      const stops = new Map<string, StopInfo>();
      for (const { properties: p, geometry } of fc.features) {
        stops.set(String(p.stop_id), {
          stopId: String(p.stop_id),
          name: p.name,
          position: { lon: geometry.coordinates[0], lat: geometry.coordinates[1] },
          lines: String(p.routes ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        });
      }
      return stops;
    });
    this.stopsPromise.catch(() => (this.stopsPromise = null)); // allow a retry
    return this.stopsPromise;
  }

  /** Every direction of every tracked line, stops in travel order (from segments.geojson). */
  chains(): Promise<DirectionChain[]> {
    this.chainsPromise ??= firstValueFrom(
      this.http.get<
        GeoJsonCollection<{ route_id: string; direction_id: number; sequence: number; from_stop_id: string; to_stop_id: string }, number[][]>
      >(dataUrl('segments.geojson')),
    ).then((fc) => {
      const byDirection = new Map<string, typeof fc.features>();
      for (const f of fc.features) {
        const key = `${f.properties.route_id}:${f.properties.direction_id}`;
        byDirection.set(key, [...(byDirection.get(key) ?? []), f]);
      }
      return [...byDirection.values()].map((features) => {
        features.sort((a, b) => a.properties.sequence - b.properties.sequence);
        const stopIds: string[] = [];
        const segments: DirectionChain['segments'] = [];
        for (const f of features) {
          const from = String(f.properties.from_stop_id);
          if (stopIds[stopIds.length - 1] !== from) stopIds.push(from); // first segment, or after a gap
          segments.push({ fromIndex: stopIds.length - 1, path: f.geometry.coordinates.map(([lon, lat]) => ({ lon, lat })) });
          stopIds.push(String(f.properties.to_stop_id));
        }
        return {
          routeId: String(features[0].properties.route_id),
          directionId: Number(features[0].properties.direction_id),
          stopIds,
          segments,
        };
      });
    });
    this.chainsPromise.catch(() => (this.chainsPromise = null));
    return this.chainsPromise;
  }
}

function dataUrl(file: string): string {
  return new URL(`data/${file}`, document.baseURI).href;
}
