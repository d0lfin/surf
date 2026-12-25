import { DEG, ROT, clamp, delta, mix, project, wrap } from './geo.js';
import { windSea } from './forecast.js';

const G = 9.81;
export const RIDER_HEIGHT = 1.75;
export const BOTTOMS = {
  // Breaker index, typical grade at the lip, sharpness and label. These are
  // illustrative engineering assumptions, not measurements inside a reef.
  sand: { gamma: 0.72, grade: 0.024, steep: 0.3, label: 'Песчаное дно' },
  deep: { gamma: 0.7, grade: 0.035, steep: 0.44, label: 'Глубокий риф' },
  reef: { gamma: 0.78, grade: 0.068, steep: 0.69, label: 'Риф' },
  shallow: { gamma: 0.82, grade: 0.095, steep: 0.88, label: 'Мелкий риф' },
};
export const SIDES = { left: 'Левая', right: 'Правая', both: 'Левая и правая' };

// Solve omega² = g k tanh(k d) for positive k. Units: m, s, rad.
export function dispersion(period, depth) {
  const w = (2 * Math.PI) / period,
    d = Math.max(0.02, depth);
  let k = Math.max((w * w) / G, w / Math.sqrt(G * d));
  for (let i = 0; i < 6; i++) {
    const th = Math.tanh(k * d);
    k -= (G * k * th - w * w) / (G * (th + k * d * (1 - th * th)));
  }
  const phaseSpeed = w / k;
  const groupSpeed = phaseSpeed * 0.5 * (1 + (2 * k * d) / Math.sinh(2 * k * d));
  return { length: (2 * Math.PI) / k, phaseSpeed, groupSpeed };
}

export function depthAt(grid, x, z) {
  // Uniform 32 m cells, sampled from GMRT's coarser (~61 m) output.
  const u = clamp((x + 6144) / 32, 0, 447.9999),
    v = clamp((z + 4608) / 32, 0, 255.9999);
  const c = Math.floor(u),
    r = Math.floor(v),
    i = c + r * 449;
  return mix(mix(grid[i], grid[i + 1], u - c), mix(grid[i + 449], grid[i + 450], u - c), v - r) / 10;
}

export function prepareSpot(spot, grid) {
  const { x, z } = project(spot.lon, spot.lat);
  const b = spot.normal * DEG - ROT;
  const depth = (out, side = 0) =>
    depthAt(grid, x + out * Math.sin(b) - side * Math.cos(b), z - out * Math.cos(b) - side * Math.sin(b));
  const offshore = depth(640),
    inner = depth(220);
  // Only infer a broad shelf trend beyond the line-up. The bathymetry
  // cannot resolve the last few metres or the relief of an individual coral head.
  const shelfSlope = clamp((offshore - inner) / 420, 0.002, 0.055);
  const skew = Math.atan2(depth(460, -220) - depth(460, 220), Math.max(3, 2 * offshore)) / DEG;
  return {
    ...spot,
    x,
    z,
    shelfSlope,
    shelfBearing: wrap(spot.normal + clamp(skew, -18, 18) * 0.5),
    shelfDepth: Math.max(offshore, 3),
  };
}

// A simplified refracting ray with a depth-limited breaker. Inputs are
// meteorological "from" bearings; return both "from" and propagation bearings.
export function breakAt(spot, weather) {
  const profile = BOTTOMS[spot.bottom];
  const air = weather.wind ?? 0;
  const onshore = air * Math.cos(delta(spot.normal, weather.windFrom ?? spot.normal) * DEG);
  const windOnly = !(weather.period > 0 && Number.isFinite(weather.waveFrom) && weather.height != null);
  const fetch = Math.max(0, onshore / (air || 1)) * 60000;
  const local = windSea(air, fetch);
  const offshoreHeight = windOnly ? local.height : weather.height;
  const period = windOnly ? local.period : weather.period;
  const source = windOnly ? weather.windFrom : weather.waveFrom;
  const normal = spot.shelfBearing ?? spot.normal;
  const slope = spot.shelfSlope ?? 0.015;
  const inc = delta(normal, source ?? normal);
  const incidence = clamp(inc, -85, 85) * DEG;
  const power = clamp(Math.cos(inc * DEG), 0, 1);
  const relativeLevel = clamp(weather.tide ?? 0, -1.2, 1.2);
  const grade = 0.8 * profile.grade + 0.2 * slope;
  const speed = period > 0 ? (G * period) / (2 * Math.PI) : 0;
  const windLoss = clamp(1 - Math.max(0, onshore) * 0.014, 0.73, 1);
  // Do not superpose a second wind sea on total significant wave height.
  const compression = clamp(1 + (slope - 0.015) * 2.1, 0.94, 1.08);
  const received =
    offshoreHeight *
    spot.exposure *
    compression *
    windLoss *
    Math.sqrt(power) *
    clamp(1 - relativeLevel * (0.1 + profile.steep * 0.09), 0.78, 1.19);
  const windType = !Number.isFinite(weather.wind)
    ? 'Нет данных'
    : air < 0.8
      ? 'Штиль'
      : onshore < -air * 0.5
        ? 'От берега'
        : onshore > air * 0.5
          ? 'К берегу'
          : 'Боковой';
  const base = {
    id: spot.id,
    windOnly,
    windType,
    onshore,
    windFrom: weather.windFrom,
    wind: air,
    chop: clamp((air + 0.7 * onshore) / 11),
    period,
    frequency: period > 0 ? 1 / period : 0,
    offshoreHeight,
    level: relativeLevel,
    deepLength: speed * period,
    width: spot.width,
    from: normal,
    toward: wrap(normal + 180),
    x: spot.x,
    z: spot.z,
    steep: clamp(profile.steep - 0.022 * onshore - 0.13 * relativeLevel, 0.15, 1),
    side: spot.side,
    slope: grade,
    height: 0,
    depth: 0,
    length: 0,
    speed: 0,
    surfers: 0,
  };
  if (received < 0.025 || !speed) return base;
  // Conserve normal energy flux (linear shoaling, Snell's law) until
  // H(d) = gamma*d. This avoids applying an arbitrary height multiplier at a pin.
  function transformed(depth) {
    const w = dispersion(period, depth);
    const angle = Math.asin(clamp((w.phaseSpeed / speed) * Math.sin(incidence), -0.999, 0.999));
    const shoaling = Math.sqrt((speed * 0.5) / w.groupSpeed);
    const refraction = Math.sqrt(Math.cos(incidence) / Math.cos(angle));
    return { ...w, angle, height: received * shoaling * refraction };
  }
  let lo = 0.02,
    hi = Math.max(15, received * 3);
  for (let step = 0; step < 18; step++) {
    const d = (lo + hi) * 0.5;
    if (transformed(d).height > profile.gamma * d) lo = d;
    else hi = d;
  }
  const depth = (lo + hi) * 0.5;
  const w = transformed(depth);
  const from = wrap(normal + w.angle / DEG),
    heading = from * DEG - ROT;
  const shift = clamp((depth - 1.55 - relativeLevel) / grade, -26, 45);
  const tooRough =
    !Number.isFinite(weather.wind) ||
    air > 13 ||
    weather.gust > 21 ||
    weather.stormModels >= 2 ||
    w.height > 3.8;
  return {
    ...base,
    from,
    toward: wrap(from + 180),
    height: w.height,
    depth,
    length: w.length,
    speed: w.phaseSpeed,
    x: spot.x + Math.sin(heading) * shift,
    z: spot.z - Math.cos(heading) * shift,
    surfers:
      tooRough || w.height < 0.37
        ? 0
        : w.height > 2.3
          ? 1
          : clamp(Math.round(spot.width / 54 + (2 - air) * 0.21 - w.height * 0.6), 2, 6),
  };
}
