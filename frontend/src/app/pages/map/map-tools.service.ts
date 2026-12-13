import { Injectable, inject, signal } from '@angular/core';
import Graphic from '@arcgis/core/Graphic';
import Point from '@arcgis/core/geometry/Point';
import type FeatureLayer from '@arcgis/core/layers/FeatureLayer';
import type GeoJSONLayer from '@arcgis/core/layers/GeoJSONLayer';
import type GraphicsLayer from '@arcgis/core/layers/GraphicsLayer';
import FeatureEffect from '@arcgis/core/layers/support/FeatureEffect';
import FeatureFilter from '@arcgis/core/layers/support/FeatureFilter';
import SimpleFillSymbol from '@arcgis/core/symbols/SimpleFillSymbol';
import SimpleLineSymbol from '@arcgis/core/symbols/SimpleLineSymbol';
import SimpleMarkerSymbol from '@arcgis/core/symbols/SimpleMarkerSymbol';
import { LonLat, haversineMeters } from '../../core/geo';
import { WalkingError, WalkingService } from '../../core/walking.service';
import { ROUTE_TYPE_STYLES, routeTypeStyle } from './route-types';

type DataLayer = FeatureLayer | GeoJSONLayer;

export interface LineOption {
  routeId: string;
  shortName: string;
  routeType: number;
  label: string;
}

interface StopRecord {
  objectId: number;
  name: string;
  /** Line short names that stop here, from the `routes` text field ("69, 97"). */
  lines: string[];
  position: LonLat;
}

export interface WalkResult {
  stopName: string;
  stopLines: string;
  minutes: number;
  meters: number;
  startSource: 'gps' | 'map';
}

export interface MapContext {
  mapEl: HTMLArcgisMapElement;
  routesLayer: DataLayer;
  stopsLayer: DataLayer;
  walkLayer: GraphicsLayer;
  areaLayer: GraphicsLayer;
}

/** A start point further than this from every stop of the line is "far from our lines". */
const MAX_START_DISTANCE_M = 5000;
export const AREA_BREAKS_MIN = [5, 10];
export const AREA_COLORS: Record<number, [number, number, number, number]> = {
  5: [124, 58, 237, 0.45],
  10: [124, 58, 237, 0.18],
};

const startSymbol = new SimpleMarkerSymbol({
  style: 'circle',
  size: 14,
  color: '#111827',
  outline: new SimpleLineSymbol({ color: '#FFFFFF', width: 2 }),
});
const targetStopSymbol = new SimpleMarkerSymbol({
  style: 'circle',
  size: 16,
  color: '#F59E0B',
  outline: new SimpleLineSymbol({ color: '#1F2937', width: 2 }),
});
const walkLineSymbol = new SimpleLineSymbol({ color: '#7C3AED', width: 4, style: 'short-dash' });

/**
 * State shared by the side panel (MapPanel) and the map page (MapPage), plus the map actions.
 * ArcGIS services are called only from explicit user actions (buttons, popup action, map click in pick mode).
 */
@Injectable({ providedIn: 'root' })
export class MapToolsService {
  private walking = inject(WalkingService);

  readonly ready = signal(false);
  readonly lines = signal<LineOption[]>([]);
  readonly selectedRouteId = signal<string | null>(null);
  readonly pickingStart = signal(false);
  readonly busy = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly walk = signal<WalkResult | null>(null);
  readonly area = signal<{ stopName: string } | null>(null);
  /** True while a start point picked on the map replaces the browser location. */
  readonly hasPickedStart = signal(false);

  private ctx: MapContext | null = null;
  private stops: StopRecord[] | null = null;
  private pickedStart: LonLat | null = null;

  async attach(ctx: MapContext) {
    this.ctx = ctx;
    this.ready.set(true);
    try {
      this.lines.set(await loadLines(ctx.routesLayer));
    } catch (err) {
      console.warn('[STB Live] Could not read the lines from the routes layer:', err);
      this.error.set('Nu am putut citi liniile din layer-ul de trasee.');
    }
  }

  detach() {
    this.ctx = null;
    this.stops = null;
    this.pickedStart = null;
    this.hasPickedStart.set(false);
    this.ready.set(false);
    this.lines.set([]);
    this.selectedRouteId.set(null);
    this.pickingStart.set(false);
    this.busy.set(null);
    this.error.set(null);
    this.notice.set(null);
    this.walk.set(null);
    this.area.set(null);
  }

  selectedLine(): LineOption | null {
    return this.lines().find((l) => l.routeId === this.selectedRouteId()) ?? null;
  }

  /** Highlights the line and its stops (others stay visible, faded); null restores the map. */
  async selectLine(routeId: string | null) {
    const ctx = this.ctx;
    if (!ctx) return;
    this.selectedRouteId.set(routeId);
    this.clearRouteKeepingStart();
    this.error.set(null);
    const line = this.selectedLine();
    if (!line) {
      ctx.routesLayer.featureEffect = null;
      ctx.stopsLayer.featureEffect = null;
      return;
    }
    try {
      const routeField = ctx.routesLayer.fieldsIndex.get('route_id');
      const value = routeField?.type === 'string' ? `'${line.routeId.replace(/'/g, "''")}'` : Number(line.routeId);
      const where = `route_id = ${value}`;
      ctx.routesLayer.featureEffect = new FeatureEffect({
        filter: new FeatureFilter({ where }),
        includedEffect: 'drop-shadow(0px 0px 3px #111827)',
        excludedEffect: 'opacity(25%) grayscale(60%)',
      });
      const stops = (await this.loadStops()).filter((s) => s.lines.includes(line.shortName));
      ctx.stopsLayer.featureEffect = new FeatureEffect({
        filter: new FeatureFilter({ objectIds: stops.map((s) => s.objectId) }),
        includedEffect: 'drop-shadow(0px 0px 4px #111827)',
        excludedEffect: 'opacity(30%)',
      });
      const { extent } = await ctx.routesLayer.queryExtent({ where });
      if (extent && this.selectedRouteId() === line.routeId) await ctx.mapEl.goTo(extent.expand(1.2));
    } catch (err) {
      console.warn('[STB Live] Could not highlight the line:', err);
      this.error.set('Nu am putut evidenția linia pe hartă.');
    }
  }

  /** "Cea mai apropiată stație": from the point picked on the map if any, otherwise the browser location. */
  async nearestStop() {
    if (!this.ctx || this.busy() || !this.selectedLine()) return;
    this.error.set(null);
    this.notice.set(null);
    if (this.pickedStart) {
      await this.routeFrom(this.pickedStart, 'map');
      return;
    }
    this.busy.set('Se caută locația ta…');
    let start: LonLat;
    try {
      start = await browserLocation();
    } catch (err) {
      this.busy.set(null);
      this.error.set(`${(err as Error).message} Poți alege punctul de start pe hartă.`);
      return;
    }
    this.busy.set(null);
    await this.routeFrom(start, 'gps');
  }

  /** The next click on the map becomes the start point. */
  startPicking() {
    if (!this.ctx || this.busy()) return;
    this.error.set(null);
    this.pickingStart.set(true);
    this.notice.set('Dă click pe hartă pentru punctul de start.');
  }

  cancelPicking() {
    this.pickingStart.set(false);
    this.notice.set(null);
  }

  /** Called by the map page for a click while picking. Returns true if the click was consumed. */
  async onMapClick(mapPoint: Point | null | undefined): Promise<boolean> {
    if (!this.pickingStart() || !mapPoint) return false;
    this.pickingStart.set(false);
    this.notice.set(null);
    const start = { lon: mapPoint.longitude ?? NaN, lat: mapPoint.latitude ?? NaN };
    if (!Number.isFinite(start.lon) || !Number.isFinite(start.lat)) return true;
    this.pickedStart = start;
    this.hasPickedStart.set(true);
    if (this.selectedLine()) {
      await this.routeFrom(start, 'map');
    } else {
      this.drawStart(start);
      this.notice.set('Punctul de start e ales. Alege o linie și apasă „Cea mai apropiată stație”.');
    }
    return true;
  }

  /** "Șterge ruta": removes the route, the target stop and the start point. */
  clearRoute() {
    this.ctx?.walkLayer.removeAll();
    this.walk.set(null);
    this.pickedStart = null;
    this.hasPickedStart.set(false);
    this.notice.set(null);
  }

  /** On a line change the old route no longer applies, but a start picked on the map is kept. */
  private clearRouteKeepingStart() {
    const walkLayer = this.ctx?.walkLayer;
    walkLayer?.graphics.filter((g) => g.attributes?.['kind'] !== 'start').forEach((g) => walkLayer.remove(g));
    this.walk.set(null);
  }

  /** Popup action on a stop: 5 / 10 minute walking area. A new area replaces the old one. */
  async showArea(stopObjectId: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.busy()) {
      this.notice.set('Așteaptă să se termine calculul în curs.');
      return;
    }
    this.error.set(null);
    try {
      const stop = (await this.loadStops()).find((s) => s.objectId === stopObjectId);
      if (!stop) throw new WalkingError('Stația nu a fost găsită în layer-ul de stații.');
      this.busy.set(`Se calculează zona pe jos pentru ${stop.name}…`);
      const bands = await this.walking.area(stop.position, AREA_BREAKS_MIN);
      ctx.areaLayer.removeAll();
      ctx.areaLayer.addMany(
        bands.map(
          (band) =>
            new Graphic({
              geometry: band.geometry,
              attributes: { minutes: band.toMinutes },
              symbol: new SimpleFillSymbol({
                color: AREA_COLORS[band.toMinutes] ?? [124, 58, 237, 0.18],
                outline: new SimpleLineSymbol({ color: [124, 58, 237, 0.8], width: 1 }),
              }),
            }),
        ),
      );
      this.area.set({ stopName: stop.name });
    } catch (err) {
      this.error.set(messageOf(err));
    } finally {
      this.busy.set(null);
    }
  }

  clearArea() {
    this.ctx?.areaLayer.removeAll();
    this.area.set(null);
  }

  private async routeFrom(start: LonLat, startSource: 'gps' | 'map') {
    const ctx = this.ctx;
    const line = this.selectedLine();
    if (!ctx || !line) return;
    ctx.walkLayer.removeAll();
    this.walk.set(null);
    try {
      const lineStops = (await this.loadStops()).filter((s) => s.lines.includes(line.shortName));
      if (!lineStops.length) throw new WalkingError(`Nicio stație găsită pentru linia ${line.label}.`);
      // Straight-line distance on WGS84 (Haversine), never in Web Mercator.
      const nearest = lineStops
        .map((stop) => ({ stop, meters: haversineMeters(start, stop.position) }))
        .reduce((best, c) => (c.meters < best.meters ? c : best));
      if (nearest.meters > MAX_START_DISTANCE_M) {
        this.drawStart(start);
        throw new WalkingError(
          `Punctul de start e la ${(nearest.meters / 1000).toFixed(1)} km de cea mai apropiată stație a liniei ` +
            `${line.label}, prea departe pentru o rută pe jos. Alege punctul de start pe hartă.`,
        );
      }
      this.drawStart(start);
      ctx.walkLayer.add(new Graphic({ geometry: toPoint(nearest.stop.position), symbol: targetStopSymbol }));
      this.busy.set('Se calculează ruta pe jos…');
      const route = await this.walking.route(start, nearest.stop.position);
      ctx.walkLayer.graphics.add(new Graphic({ geometry: route.geometry, symbol: walkLineSymbol }), 0); // under markers
      this.walk.set({
        stopName: nearest.stop.name,
        stopLines: nearest.stop.lines.join(', '),
        minutes: route.minutes,
        meters: route.meters,
        startSource,
      });
      this.busy.set(null); // the result is shown; the zoom below is only animation
      if (route.geometry.extent) await ctx.mapEl.goTo(route.geometry.extent.expand(1.6));
    } catch (err) {
      this.error.set(messageOf(err));
    } finally {
      this.busy.set(null);
    }
  }

  private drawStart(start: LonLat) {
    const walkLayer = this.ctx?.walkLayer;
    if (!walkLayer) return;
    walkLayer.graphics.filter((g) => g.attributes?.['kind'] === 'start').forEach((g) => walkLayer.remove(g));
    walkLayer.add(new Graphic({ geometry: toPoint(start), symbol: startSymbol, attributes: { kind: 'start' } }));
  }

  /** Stops of the stops layer in WGS84, read once (a layer query, not a routing service call). */
  private async loadStops(): Promise<StopRecord[]> {
    if (this.stops) return this.stops;
    const layer = this.ctx!.stopsLayer;
    await layer.load();
    const oidField = layer.objectIdField;
    const { features } = await layer.queryFeatures({
      where: '1=1',
      outFields: [oidField, 'name', 'routes'],
      returnGeometry: true,
      outSpatialReference: { wkid: 4326 },
    });
    this.stops = features
      .filter((f) => f.geometry)
      .map((f) => {
        const p = f.geometry as Point;
        return {
          objectId: Number(f.attributes[oidField]),
          name: String(f.attributes['name'] ?? ''),
          lines: String(f.attributes['routes'] ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          position: { lon: p.x, lat: p.y },
        };
      });
    return this.stops;
  }
}

/** Distinct lines of the routes layer (one feature per direction), sorted by vehicle type, then number. */
async function loadLines(routesLayer: DataLayer): Promise<LineOption[]> {
  const { features } = await routesLayer.queryFeatures({
    where: '1=1',
    outFields: ['route_id', 'short_name', 'route_type'],
    returnGeometry: false,
  });
  const byId = new Map<string, LineOption>();
  for (const { attributes: a } of features) {
    const routeId = String(a['route_id']);
    const shortName = String(a['short_name']);
    const routeType = Number(a['route_type']);
    byId.set(routeId, { routeId, shortName, routeType, label: `${routeTypeStyle(routeType)?.label ?? 'Linia'} ${shortName}` });
  }
  const typeOrder = (t: number) => {
    const i = ROUTE_TYPE_STYLES.findIndex((s) => s.value === t);
    return i < 0 ? ROUTE_TYPE_STYLES.length : i;
  };
  return [...byId.values()].sort(
    (a, b) => typeOrder(a.routeType) - typeOrder(b.routeType) || a.shortName.localeCompare(b.shortName, 'ro', { numeric: true }),
  );
}

function browserLocation(): Promise<LonLat> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Browserul nu oferă acces la locație.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lon: pos.coords.longitude, lat: pos.coords.latitude }),
      (err) =>
        reject(
          new Error(
            err.code === err.PERMISSION_DENIED
              ? 'Accesul la locație a fost refuzat.'
              : 'Locația ta nu e disponibilă acum.',
          ),
        ),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  });
}

function toPoint({ lon, lat }: LonLat): Point {
  return new Point({ longitude: lon, latitude: lat, spatialReference: { wkid: 4326 } });
}

function messageOf(err: unknown): string {
  if (err instanceof WalkingError) return err.message;
  console.warn('[STB Live] Unexpected error in the map tools:', err);
  return 'A apărut o eroare neașteptată. Încearcă din nou.';
}
