// North is 22° counterclockwise from the local -Z axis. X follows the coast,
// Z increases offshore. The scale of the local 3D world is one unit per metre.
export const DEG = Math.PI / 180;
export const ROT = 22 * DEG;
const c = Math.cos(ROT),
  s = Math.sin(ROT);
export const ORIGIN = [80.362, 5.9735];
export function project(lon, lat) {
  const x = (lon - ORIGIN[0]) * 110710,
    z = (ORIGIN[1] - lat) * 110586;
  return { x: c * x + s * z, z: -s * x + c * z };
}
export function unproject(x, z) {
  return [ORIGIN[0] + (c * x - s * z) / 110710, ORIGIN[1] - (s * x + c * z) / 110586];
}
export const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(x, hi));
export const mix = (a, b, t) => a + (b - a) * t;
export const wrap = (a, period = 360) => ((a % period) + period) % period;
export const delta = (a, b) => wrap(b - a + 180) - 180;
export function smooth(a, b, n) {
  const t = clamp((n - a) / (b - a));
  return t * t * (3 - 2 * t);
}
export function compass(deg) {
  return ['С', 'СВ', 'В', 'ЮВ', 'Ю', 'ЮЗ', 'З', 'СЗ'][Math.round(wrap(deg) / 45) % 8];
}
export function distanceKm(lon, lat) {
  const { x, z } = project(lon, lat);
  return Math.hypot(x, z) / 1000;
}
