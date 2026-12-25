// Sri Lanka has used UTC+05:30 year-round since 2006. All public functions use
// milliseconds since the Unix epoch unless explicitly named otherwise.
export const HOUR = 3600000,
  DAY = 24 * HOUR,
  LK = 5.5 * HOUR;
export const isoDay = ms => new Date(ms).toISOString().slice(0, 10);
export const localDay = ms => isoDay(ms + LK);
export const midnight = day => Date.parse(day + 'T00:00:00+05:30');
export const shiftDay = (day, offset) => isoDay(Date.parse(day) + offset * DAY);
export const localTime = ms => new Date(ms + LK).toISOString().slice(11, 16);
export const shortDate = (ms, format = { day: 'numeric', month: 'short' }) =>
  new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Colombo', ...format }).format(ms).replaceAll('.', '');
export function windowFor(day) {
  return { start: midnight(day) - 5 * DAY, end: midnight(day) + 6 * DAY - HOUR / 2 };
}
