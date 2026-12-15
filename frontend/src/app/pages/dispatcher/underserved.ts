import Graphic from '@arcgis/core/Graphic';
import type Polygon from '@arcgis/core/geometry/Polygon';
import type Polyline from '@arcgis/core/geometry/Polyline';
import * as differenceOperator from '@arcgis/core/geometry/operators/differenceOperator';
import * as geodesicBufferOperator from '@arcgis/core/geometry/operators/geodesicBufferOperator';
import * as geodeticAreaOperator from '@arcgis/core/geometry/operators/geodeticAreaOperator';
import GraphicsLayer from '@arcgis/core/layers/GraphicsLayer';
import SimpleFillSymbol from '@arcgis/core/symbols/SimpleFillSymbol';
import SimpleLineSymbol from '@arcgis/core/symbols/SimpleLineSymbol';
import type { DataLayer } from '../../core/arcgis-setup';
import { LonLat } from '../../core/geo';
import { WalkingService } from '../../core/walking.service';

/** Study area: everything within this distance of the tracked lines (geodesic buffer, WGS84). */
export const CORRIDOR_M = 1000;
/** Served = a stop of the chosen lines within this many minutes on foot (real street network). */
export const SERVED_MIN = 10;

export const COVERED_FILL = [37, 125, 224, 0.16];
export const UNDERSERVED_COLOR = [220, 60, 61, 0.85];

export interface UnderservedResult {
  stops: number;
  corridorKm2: number;
  underservedKm2: number;
}

/**
 * Underserved zones: the corridor around the lines minus the area within SERVED_MIN minutes on foot
 * of one of their stops (ArcGIS Service Area, all stops in one request). Drawn under the routes:
 * covered area in light blue, underserved area hatched in red (the hatch keeps it readable without colour).
 */
export class UnderservedZones {
  readonly layer = new GraphicsLayer({ title: 'Zone slab deservite', listMode: 'hide' });
  private cache = new Map<string, { covered: Polygon; underserved: Polygon | null; result: UnderservedResult }>();

  constructor(private walking: WalkingService) {}

  /** routeIds = null: all tracked lines. Cached per set of lines (each computation costs ArcGIS credits). */
  async compute(routesLayer: DataLayer, routeIds: string[] | null, stops: LonLat[]): Promise<UnderservedResult> {
    const key = routeIds ? [...routeIds].sort().join(',') : '*';
    let entry = this.cache.get(key);
    if (!entry) {
      const where = routeIds ? `route_id IN (${routeIds.map((id) => `'${id.replace(/'/g, "''")}'`).join(',')})` : '1=1';
      const { features } = await routesLayer.queryFeatures({ where, returnGeometry: true, outSpatialReference: { wkid: 4326 } });
      const lines = features.map((f) => f.geometry as Polyline).filter(Boolean);

      const bands = await this.walking.coverage(stops, [SERVED_MIN]);
      const covered = bands[bands.length - 1].geometry;

      await Promise.all([geodesicBufferOperator.load(), geodeticAreaOperator.load()]);
      const [corridor] = geodesicBufferOperator.executeMany(lines, [CORRIDOR_M], { union: true, unit: 'meters' });
      const underserved = (differenceOperator.execute(corridor, covered) as Polygon | null | undefined) ?? null;
      const km2 = (g: Polygon | null) => (g ? geodeticAreaOperator.execute(g, { unit: 'square-kilometers' }) : 0);
      entry = {
        covered,
        underserved,
        result: { stops: stops.length, corridorKm2: km2(corridor), underservedKm2: km2(underserved) },
      };
      this.cache.set(key, entry);
    }
    this.layer.removeAll();
    this.layer.add(
      new Graphic({
        geometry: entry.covered,
        symbol: new SimpleFillSymbol({ color: COVERED_FILL, outline: new SimpleLineSymbol({ color: [37, 125, 224, 0.5], width: 1 }) }),
      }),
    );
    if (entry.underserved) {
      this.layer.add(
        new Graphic({
          geometry: entry.underserved,
          symbol: new SimpleFillSymbol({
            style: 'backward-diagonal',
            color: UNDERSERVED_COLOR,
            outline: new SimpleLineSymbol({ color: UNDERSERVED_COLOR, width: 1.5 }),
          }),
        }),
      );
    }
    return entry.result;
  }

  clear() {
    this.layer.removeAll();
  }
}
