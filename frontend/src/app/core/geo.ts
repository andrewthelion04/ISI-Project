/**
 * Geodesic helpers on WGS84 longitude/latitude.
 * Never compute distances from the map's Web Mercator coordinates (see CLAUDE.md, "Reguli de calcul").
 */
export interface LonLat {
  lon: number;
  lat: number;
}

/** Mean Earth radius (IUGG), metres. */
const EARTH_RADIUS_M = 6371008.8;

const toRadians = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres (Haversine formula). */
export function haversineMeters(a: LonLat, b: LonLat): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Length in metres of a path given as [lon, lat] vertices. */
export function pathLengthMeters(path: number[][]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    total += haversineMeters({ lon: path[i - 1][0], lat: path[i - 1][1] }, { lon: path[i][0], lat: path[i][1] });
  }
  return total;
}
