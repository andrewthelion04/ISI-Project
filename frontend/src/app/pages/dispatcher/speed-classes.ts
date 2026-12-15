/**
 * Speed classes of the speed map (commercial speed on a segment, stops included).
 * Status colours (critical / warning / good): slow is a problem, fast is fine. Colour never carries
 * the class alone: every class has a label, the slower classes are drawn thicker, and each line has
 * a dark casing so the yellow stays visible on the light basemap.
 */
export interface SpeedClass {
  id: 'slow' | 'medium' | 'fast';
  label: string;
  range: string;
  color: string;
  /** Line width in px (the casing is 2 px wider). */
  width: number;
}

/** Thresholds in km/h: slow <= SLOW_MAX_KMH < medium < FAST_MIN_KMH <= fast. */
export const SLOW_MAX_KMH = 8;
export const FAST_MIN_KMH = 15;

export const SPEED_CLASSES: SpeedClass[] = [
  { id: 'slow', label: 'Lent', range: `≤ ${SLOW_MAX_KMH} km/h`, color: '#dc3c3d', width: 6 },
  { id: 'medium', label: 'Mediu', range: `${SLOW_MAX_KMH}–${FAST_MIN_KMH} km/h`, color: '#fbb315', width: 4.5 },
  { id: 'fast', label: 'Rapid', range: `≥ ${FAST_MIN_KMH} km/h`, color: '#0aac23', width: 3.5 },
];

export const CASING_COLOR = [31, 41, 55, 0.8];

export function speedClass(kmh: number): SpeedClass {
  if (kmh <= SLOW_MAX_KMH) return SPEED_CLASSES[0];
  if (kmh < FAST_MIN_KMH) return SPEED_CLASSES[1];
  return SPEED_CLASSES[2];
}

/** Current hour (0-23) in Europe/Bucharest, the time zone of the statistics. */
export function currentLocalHour(): number {
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Bucharest', hour: '2-digit', hourCycle: 'h23' }).format(new Date());
  return Number(hour) % 24;
}

/** "17:00–18:00" */
export function hourRange(hour: number): string {
  const pad = (h: number) => String(h % 24).padStart(2, '0');
  return `${pad(hour)}:00–${pad(hour + 1)}:00`;
}
