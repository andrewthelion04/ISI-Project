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
