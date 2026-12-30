import { DEG, ROT, clamp, delta, mix, project, wrap } from './geo.js';
import { CALM_WIND, highWind, windSea } from './forecast.js';
import { G, crossingOf, incidentSystems, waveEnergy } from './waves.js';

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

function relativeWind(speed, from, onshore) {
  if (!Number.isFinite(speed)) return { windType: 'Нет данных' };
  if (speed < CALM_WIND) return { windType: 'Штиль' };
  if (!Number.isFinite(from)) return { windType: 'Без направления' };
  const normal = onshore / speed;
  if (Math.abs(normal) < Math.sin(15 * DEG)) return { windType: 'Боковой', windSide: 'cross' };
  const angled = Math.abs(normal) < Math.cos(45 * DEG);
  if (normal > 0) return { windType: angled ? 'Боковой к берегу' : 'К берегу', windSide: 'onshore' };
  return { windType: angled ? 'Боковой от берега' : 'От берега', windSide: 'offshore' };
}

// Refract simultaneous wave systems to a common depth-limited breaker.
// The board rides one equivalent breaker, with its own period and heading.
export function breakAt(spot, weather) {
  const profile = BOTTOMS[spot.bottom];
  const air = weather.wind ?? 0;
  const onshore = Number.isFinite(weather.windFrom)
    ? air * Math.cos(delta(spot.normal, weather.windFrom) * DEG)
    : 0;
  const windOnly = !Number.isFinite(weather.height);
  const fetch = Math.max(0, onshore / (air || 1)) * 60000;
  const local = windSea(air, fetch);
  const offshoreHeight = windOnly ? local.height : weather.height;
  const period = windOnly ? local.period : (weather.period ?? 0);
  const source = windOnly ? weather.windFrom : weather.waveFrom;
  const normal = spot.shelfBearing ?? spot.normal;
  const slope = spot.shelfSlope ?? 0.015;
  // An isolated wind-wave record can be a small part of an otherwise
  // unresolved sea. Do not assign the entire ensemble to that partition.
  const split = !windOnly && weather.systems?.some(s => !s.wind);
  const single = Number.isFinite(source) && offshoreHeight > 0 ? [{ from: source, period, power: 1 }] : [];
  const { rays, reception } = incidentSystems(split ? weather.systems : single, normal);
  const incoming = rays.filter(ray => ray.weight > 0);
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
    Math.sqrt(reception) *
    clamp(1 - relativeLevel * (0.1 + profile.steep * 0.09), 0.78, 1.19);
  const known = !windOnly && (rays.length > 0 || offshoreHeight === 0);
  const canEstimate =
    windOnly && Number.isFinite(weather.wind) && (air === 0 || Number.isFinite(weather.windFrom));
  const { energy, power } = waveEnergy(known ? received : null, period);
  const base = {
    id: spot.id,
    windOnly,
    hasHeight: known || canEstimate,
    ...relativeWind(weather.wind, weather.windFrom, onshore),
    energy,
    power,
    arrivalFrom: known ? (incoming[0]?.from ?? null) : null,
    systems: split ? rays : [],
    crossing: null,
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
  // The shares already include cos(incidence). Preserve the sum of normal
  // fluxes at depth d, then combine independent variances, never amplitudes.
  function transformed(depth, final = false) {
    let variance = 0,
      east = 0,
      north = 0;
    for (const ray of incoming) {
      const { phaseSpeed, groupSpeed } = dispersion(ray.period, depth);
      const deepSpeed = (G * ray.period) / (2 * Math.PI);
      const angle = Math.asin(clamp((phaseSpeed / deepSpeed) * Math.sin(ray.incidence), -0.999, 0.999));
      const weight = ray.share / (groupSpeed * Math.cos(angle));
      variance += weight;
      if (final) {
        ray.nearFrom = wrap(normal + angle / DEG);
        ray.nearHeight = received * Math.sqrt(0.5 * speed * weight);
        east += weight * Math.sin(angle);
        north += weight * Math.cos(angle);
      }
    }
    return { height: received * Math.sqrt(0.5 * speed * variance), angle: Math.atan2(east, north) };
  }
  let lo = 0.02,
    hi = Math.max(15, received * 3);
  for (let step = 0; step < 18; step++) {
    const d = (lo + hi) * 0.5;
    if (transformed(d).height > profile.gamma * d) lo = d;
    else hi = d;
  }
  const depth = (lo + hi) * 0.5;
  const w = transformed(depth, true);
  const { length, phaseSpeed } = dispersion(period, depth);
  const from = wrap(normal + w.angle / DEG),
    heading = from * DEG - ROT;
  const shift = clamp((depth - 1.55 - relativeLevel) / grade, -26, 45);
  const tooRough =
    !Number.isFinite(weather.wind) || highWind(weather) || weather.stormModels >= 2 || w.height > 3.8;
  return {
    ...base,
    crossing: crossingOf(base.systems),
    from,
    toward: wrap(from + 180),
    height: w.height,
    depth,
    length,
    speed: phaseSpeed,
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
