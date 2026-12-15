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

/**
 * Shortest distance in metres from a point to a polyline. Each edge is measured in a local
 * equirectangular plane centred on the point (metres east/north, scaled by cos(lat)): exact enough
 * over the few hundred metres that matter here, and never the map's Web Mercator coordinates.
 */
export function distanceToPathMeters(point: LonLat, path: LonLat[]): number {
  const cosLat = Math.cos(toRadians(point.lat));
  const toLocal = (p: LonLat) => ({
    x: toRadians(p.lon - point.lon) * cosLat * EARTH_RADIUS_M,
    y: toRadians(p.lat - point.lat) * EARTH_RADIUS_M,
  });
  if (path.length === 1) return haversineMeters(point, path[0]);
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const a = toLocal(path[i - 1]);
    const b = toLocal(path[i]);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    // Projection of the point (the origin) on the edge, clamped to the edge.
    const t = len2 ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(a.x + t * dx, a.y + t * dy));
  }
  return best;
}

/** Web Mercator (wkid 102100, as sent on /ws/vehicles for display) back to WGS84 longitude/latitude. */
export function webMercatorToLonLat(x: number, y: number): LonLat {
  const R = 6378137; // Web Mercator sphere radius
  return {
    lon: (x / R) * (180 / Math.PI),
    lat: (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI),
  };
}
