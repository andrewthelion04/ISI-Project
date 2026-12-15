import type FeatureLayer from '@arcgis/core/layers/FeatureLayer';
import type GeoJSONLayer from '@arcgis/core/layers/GeoJSONLayer';

/** GTFS route_type -> label and line colour (STB colours from routes.txt), in display order. */
export const ROUTE_TYPE_STYLES = [
  { value: 0, label: 'Tramvai', color: '#BE1622' },
  { value: 11, label: 'Troleibuz', color: '#008D36' },
  { value: 3, label: 'Autobuz', color: '#1D71B8' },
];

export const DEFAULT_ROUTE_COLOR = '#6B7280';

export function routeTypeStyle(routeType: number) {
  return ROUTE_TYPE_STYLES.find((s) => s.value === routeType);
}

export interface LineOption {
  routeId: string;
  shortName: string;
  routeType: number;
  label: string;
}

/** Distinct lines of the routes layer (one feature per direction), sorted by vehicle type, then number. */
export async function loadLines(routesLayer: FeatureLayer | GeoJSONLayer): Promise<LineOption[]> {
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
