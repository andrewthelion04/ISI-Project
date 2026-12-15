/** Display helpers shared by the pages (texts in Romanian, times in Europe/Bucharest). */

/** Minutes until a vehicle arrives: 0 -> "sosește", otherwise "N min". */
export function formatArrival(minutes: number): string {
  return minutes <= 0 ? 'sosește' : `${minutes} min`;
}

/** "N minute" / "1 minut", rounded up to at least 1. */
export function formatMinutes(minutes: number): string {
  const rounded = Math.max(1, Math.round(minutes));
  return rounded === 1 ? '1 minut' : `${rounded} minute`;
}

const LOCAL_TIME = new Intl.DateTimeFormat('ro-RO', { timeZone: 'Europe/Bucharest', hour: '2-digit', minute: '2-digit' });
const LOCAL_DATE_TIME = new Intl.DateTimeFormat('ro-RO', {
  timeZone: 'Europe/Bucharest',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

/** "14:05" in Europe/Bucharest. */
export function formatLocalTime(date: Date | string): string {
  return LOCAL_TIME.format(typeof date === 'string' ? new Date(date) : date);
}

/** "15 dec., 14:05" in Europe/Bucharest. */
export function formatLocalDateTime(date: Date | string): string {
  return LOCAL_DATE_TIME.format(typeof date === 'string' ? new Date(date) : date);
}

/** Signed delay in minutes and seconds: "+2 min 30 s", "-45 s", "0 s". */
export function formatDelay(seconds: number): string {
  const sign = seconds > 0 ? '+' : seconds < 0 ? '−' : '';
  const abs = Math.abs(Math.round(seconds));
  const min = Math.floor(abs / 60);
  const sec = abs % 60;
  if (!min) return `${sign}${sec} s`;
  return sec ? `${sign}${min} min ${sec} s` : `${sign}${min} min`;
}
