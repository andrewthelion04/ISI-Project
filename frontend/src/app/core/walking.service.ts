import { Injectable } from '@angular/core';
import esriConfig from '@arcgis/core/config';
import Graphic from '@arcgis/core/Graphic';
import Point from '@arcgis/core/geometry/Point';
import type Polygon from '@arcgis/core/geometry/Polygon';
import type Polyline from '@arcgis/core/geometry/Polyline';
import * as networkService from '@arcgis/core/rest/networkService';
import * as route from '@arcgis/core/rest/route';
import * as serviceArea from '@arcgis/core/rest/serviceArea';
import * as unionOperator from '@arcgis/core/geometry/operators/unionOperator';
import FeatureSet from '@arcgis/core/rest/support/FeatureSet';
import RouteParameters from '@arcgis/core/rest/support/RouteParameters';
import ServiceAreaParameters from '@arcgis/core/rest/support/ServiceAreaParameters';
import type TravelMode from '@arcgis/core/rest/support/TravelMode';
import { LonLat, pathLengthMeters } from './geo';

const ROUTE_URL = 'https://route-api.arcgis.com/arcgis/rest/services/World/Route/NAServer/Route_World';
const SERVICE_AREA_URL =
  'https://route-api.arcgis.com/arcgis/rest/services/World/ServiceAreas/NAServer/ServiceArea_World';

/** Facilities per Service Area request accepted by ServiceArea_World (checked: 100; more -> HTTP 400). */
const MAX_FACILITIES_PER_REQUEST = 100;

/** Name of the travel mode in the service description (supportedTravelModes). */
const WALKING_MODE_NAME = 'Walking Time';

/** All inputs and outputs are WGS84; the map view projects them for display. */
const WGS84 = { wkid: 4326 };

/** An error whose message is ready to be shown to the user (Romanian). */
export class WalkingError extends Error {}

export interface WalkingRoute {
  geometry: Polyline;
  minutes: number;
  meters: number;
}

export interface WalkingAreaBand {
  /** Upper bound of the band, in minutes (the 5-10 band has toMinutes = 10). */
  toMinutes: number;
  geometry: Polygon;
}

/**
 * Walking routes and walking areas from the ArcGIS routing services, with the "Walking Time" travel mode
 * read from the service description. Reusable: the A -> B trip planner needs the same walking legs.
 * Every call goes to a paid service, so call it only on an explicit user action.
 */
@Injectable({ providedIn: 'root' })
export class WalkingService {
  /** Service description is metadata (no credits); fetched once per service and kept. */
  private travelModes = new Map<string, Promise<TravelMode>>();

  /** Walking route between two points: geometry (WGS84), duration in minutes, distance in metres. */
  async route(start: LonLat, destination: LonLat): Promise<WalkingRoute> {
    const travelMode = await this.walkingMode(ROUTE_URL);
    const params = new RouteParameters({
      stops: new FeatureSet({ features: [toGraphic(start), toGraphic(destination)] }),
      travelMode,
      accumulateAttributes: [travelMode.timeAttributeName, travelMode.distanceAttributeName],
      returnRoutes: true,
      returnDirections: false,
      returnStops: false,
      outSpatialReference: WGS84,
    });
    const result = await this.call(() => route.solve(ROUTE_URL, params));
    const graphic = result.routeResults[0]?.route;
    const geometry = graphic?.geometry as Polyline | null | undefined;
    // The time attribute of a walking travel mode is in minutes.
    const minutes = totalAttribute(graphic?.attributes, travelMode.timeAttributeName);
    if (!geometry || minutes == null) {
      console.warn('[STB Live] Unexpected walking route result; attributes:', Object.keys(graphic?.attributes ?? {}));
      throw new WalkingError('Nu s-a găsit o rută pe jos între cele două puncte.');
    }
    const meters = toMeters(graphic!.attributes, travelMode.distanceAttributeName) ?? pathLengthMeters(geometry.paths.flat());
    return { geometry, minutes, meters };
  }

  /** Walking area around a point, as one band per break (e.g. 0-5 and 5-10 minutes), smallest first. */
  async area(center: LonLat, breaksMinutes: number[]): Promise<WalkingAreaBand[]> {
    const travelMode = await this.walkingMode(SERVICE_AREA_URL);
    const params = new ServiceAreaParameters({
      facilities: new FeatureSet({ features: [toGraphic(center)] }),
      travelMode,
      defaultBreaks: breaksMinutes,
      splitPolygonsAtBreaks: true, // rings: 0-5 and 5-10, so the two colours do not stack
      trimOuterPolygon: true,
      outSpatialReference: WGS84,
    });
    const result = await this.call(() => serviceArea.solve(SERVICE_AREA_URL, params, null));
    const bands = (result.serviceAreaPolygons?.features ?? [])
      .filter((f) => f.geometry)
      .map((f) => ({ toMinutes: Number(f.attributes['ToBreak']), geometry: f.geometry as Polygon }))
      .sort((a, b) => a.toMinutes - b.toMinutes);
    if (!bands.length) throw new WalkingError('Serviciul nu a returnat nicio zonă pentru acest punct.');
    return bands;
  }

  /**
   * Area reachable on foot from ANY of the points (e.g. every stop of the network), one merged polygon
   * per break: band toMinutes = 10 is everything within 10 minutes of some point (not a ring).
   * The service takes at most 100 facilities per request, so the points go in batches (one request,
   * and its credits, per 100 points) and the batches are merged here.
   */
  async coverage(points: LonLat[], breaksMinutes: number[]): Promise<WalkingAreaBand[]> {
    if (!points.length) return [];
    const travelMode = await this.walkingMode(SERVICE_AREA_URL);
    const batches: LonLat[][] = [];
    for (let i = 0; i < points.length; i += MAX_FACILITIES_PER_REQUEST) batches.push(points.slice(i, i + MAX_FACILITIES_PER_REQUEST));
    const results = await Promise.all(
      batches.map((batch) => {
        const params = new ServiceAreaParameters({
          facilities: new FeatureSet({ features: batch.map(toGraphic) }),
          travelMode,
          defaultBreaks: breaksMinutes,
          splitPolygonsAtBreaks: false, // disks: the 10-minute polygon includes the 5-minute one
          mergeSimilarPolygonRanges: true, // one polygon per break for the whole batch
          trimOuterPolygon: true,
          outSpatialReference: WGS84,
        });
        return this.call(() => serviceArea.solve(SERVICE_AREA_URL, params, null));
      }),
    );
    const byBreak = new Map<number, Polygon[]>();
    for (const f of results.flatMap((r) => r.serviceAreaPolygons?.features ?? [])) {
      if (!f.geometry) continue;
      const toMinutes = Number(f.attributes['ToBreak']);
      byBreak.set(toMinutes, [...(byBreak.get(toMinutes) ?? []), f.geometry as Polygon]);
    }
    if (!byBreak.size) throw new WalkingError('Serviciul nu a returnat nicio zonă pentru aceste stații.');
    return [...byBreak]
      .map(([toMinutes, polygons]) => ({
        toMinutes,
        geometry: polygons.length === 1 ? polygons[0] : (unionOperator.executeMany(polygons) as Polygon),
      }))
      .sort((a, b) => a.toMinutes - b.toMinutes);
  }

  private walkingMode(url: string): Promise<TravelMode> {
    let mode = this.travelModes.get(url);
    if (!mode) {
      mode = this.call(() => networkService.fetchServiceDescription(url, esriConfig.apiKey)).then((description) => {
        const walking = description.supportedTravelModes?.find((m) => m.name === WALKING_MODE_NAME);
        if (!walking) throw new WalkingError(`Serviciul ArcGIS nu oferă modul de deplasare „${WALKING_MODE_NAME}”.`);
        return walking;
      });
      mode.catch(() => this.travelModes.delete(url)); // allow a retry after a failure
      this.travelModes.set(url, mode);
    }
    return mode;
  }

  /** Runs a service call and turns any failure into a WalkingError with a message for the user. */
  private async call<T>(request: () => Promise<T>): Promise<T> {
    if (!esriConfig.apiKey) {
      throw new WalkingError('Lipsește cheia ArcGIS (arcgisApiKey în environment.ts): rutarea nu e disponibilă.');
    }
    try {
      return await request();
    } catch (err) {
      if (err instanceof WalkingError) throw err;
      console.warn('[STB Live] ArcGIS routing service error:', err);
      const status = (err as { details?: { httpStatus?: number; messageCode?: string } })?.details?.httpStatus;
      const text = String((err as Error)?.message ?? '');
      if (status === 401 || status === 403 || status === 498 || status === 499 || /token|permission|key/i.test(text)) {
        throw new WalkingError('Cheia ArcGIS nu e validă sau nu are privilegiul necesar pentru rutare.');
      }
      throw new WalkingError('Serviciul ArcGIS de rutare nu e disponibil acum. Încearcă din nou.');
    }
  }
}

function toGraphic({ lon, lat }: LonLat): Graphic {
  return new Graphic({ geometry: new Point({ longitude: lon, latitude: lat, spatialReference: WGS84 }) });
}

/**
 * Accumulated cost of the route for a network attribute. The SDK names attributes in kebab case
 * ("walk-time", "kilometers") while the service returns "Total_WalkTime", "Total_Kilometers".
 */
function totalAttribute(attributes: Record<string, unknown> | null | undefined, attribute: string): number | null {
  const normalize = (s: string) => s.replace(/[-_\s]/g, '').toLowerCase();
  const wanted = normalize(`Total_${attribute}`);
  const key = Object.keys(attributes ?? {}).find((k) => normalize(k) === wanted);
  const value = key == null ? NaN : Number(attributes![key]);
  return Number.isFinite(value) ? value : null;
}

function toMeters(attributes: Record<string, unknown> | null | undefined, distanceAttribute: string): number | null {
  const value = totalAttribute(attributes, distanceAttribute);
  if (value == null) return null;
  if (/kilomet/i.test(distanceAttribute)) return value * 1000;
  if (/mile/i.test(distanceAttribute)) return value * 1609.344;
  if (/met/i.test(distanceAttribute)) return value;
  return null;
}
