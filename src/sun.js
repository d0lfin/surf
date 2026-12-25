import { DEG, wrap, clamp, smooth } from './geo.js';
import { HOUR, localDay, midnight } from './dates.js';

// NOAA solar calculator, apparent ecliptic longitude and equation of time.
// The azimuth is clockwise from true north. Elevation is geometric.
export function solarPosition(time, lat = 5.9735, lon = 80.362) {
  const t = (time / (24 * HOUR) - 10957.5) / 36525;
  const L = wrap(280.46646 + t * (36000.76983 + t * 0.0003032)) * DEG;
  const M = (357.52911 + t * (35999.05029 - 0.0001537 * t)) * DEG;
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c =
    Math.sin(M) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * M) * (0.019993 - 0.000101 * t) +
    0.000289 * Math.sin(3 * M);
  const omega = (125.04 - 1934.136 * t) * DEG;
  const lambda = L + (c - 0.00569 - 0.00478 * Math.sin(omega)) * DEG;
  const obliquity =
    (23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - 0.001813 * t))) / 60) / 60 + 0.00256 * Math.cos(omega)) *
    DEG;
  const dec = Math.asin(Math.sin(obliquity) * Math.sin(lambda));
  const y = Math.tan(obliquity * 0.5) ** 2;
  const eq =
    (4 / DEG) *
    (y * Math.sin(2 * L) -
      2 * e * Math.sin(M) +
      4 * e * y * Math.sin(M) * Math.cos(2 * L) -
      0.5 * y * y * Math.sin(4 * L) -
      1.25 * e * e * Math.sin(2 * M));
  const ha = (wrap(time / 60000 + eq + 4 * lon, 1440) / 4 - 180) * DEG;
  const phi = lat * DEG;
  const alt = Math.asin(
    clamp(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha), -1, 1)
  );
  const az = wrap(
    Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)) / DEG + 180
  );
  return {
    azimuth: az,
    altitude: alt / DEG,
    daylight: smooth(-7, 9, alt / DEG),
    warm: smooth(-9, 0, alt / DEG) * smooth(18, 1, alt / DEG),
  };
}

export function sunTimes(time, lat, lon) {
  const base = midnight(localDay(time));
  // -0.833° includes the average refraction at sea level and the solar radius.
  function crossing(rise) {
    let a = base + (rise ? 4 : 16) * HOUR,
      b = a + 4 * HOUR;
    for (let i = 0; i < 20; i++) {
      const m = (a + b) / 2;
      if (solarPosition(m, lat, lon).altitude > -0.833 === rise) b = m;
      else a = m;
    }
    return Math.round((a + b) / 120000) * 60000;
  }
  return { sunrise: crossing(true), sunset: crossing(false) };
}
