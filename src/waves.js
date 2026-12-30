import { DEG, delta, mix, wrap } from './geo.js';

export const G = 9.81;
const RHO = 1025; // sea water, kg/m³
const finite = Number.isFinite;
const swells = ['swell_wave', 'secondary_swell_wave', 'tertiary_swell_wave'];
const partitions = [...swells, 'wind_wave'];

// Irregular seas, significant height. Use the reported period as the
// representative deep-water period, not as the interval between sets.
export function waveEnergy(height, period) {
  if (height === 0) return { density: 0, energy: 0, power: 0 };
  if (!finite(height) || height < 0 || !finite(period) || period <= 0)
    return { density: null, energy: null, power: null };
  const density = (RHO * G * height ** 2) / 16000; // kJ/m²
  const speed = (G * period) / (2 * Math.PI);
  return {
    density,
    energy: density * speed * period, // kJ/m of crest over one wavelength
    power: (density * speed) / 2, // kW/m, group speed is c/2
  };
}

function valid(height, period, from) {
  return finite(height) && height > 0 && finite(period) && period > 0 && finite(from);
}

// Forecast centres can change the rank of the same swells between hours.
// Match complete triplets before interpolation. Never pair different models,
// fill a missing endpoint or match wind sea to swell.
export function interpolateSystems(d, i, fraction, result) {
  const usable = key =>
    [i, i + 1].every(j =>
      valid(d[key + '_height']?.[j], d[key + '_period']?.[j], d[key + '_direction']?.[j])
    );
  const keys = swells.filter(usable);
  function cost(a, b) {
    const turn = delta(d[a + '_direction'][i], d[b + '_direction'][i + 1]) / 45;
    const period = Math.log2(d[a + '_period'][i] / d[b + '_period'][i + 1]);
    return turn ** 2 + period ** 2;
  }
  // At most six permutations. Keep the provider's order on ties.
  let best = Infinity,
    order;
  function match(taken, left, score) {
    if (!left.length) {
      if (score < best) {
        best = score;
        order = taken;
      }
      return;
    }
    for (const key of left) {
      match(
        [...taken, key],
        left.filter(k => k !== key),
        score + cost(keys[taken.length], key)
      );
    }
  }
  match([], keys, 0);
  for (const [j, key] of keys.entries()) {
    const other = order[j];
    if (key === other) continue;
    for (const field of ['_height', '_period', '_direction']) {
      const a = d[key + field][i],
        b = d[other + field][i + 1];
      result[key + field] = field === '_direction' ? wrap(a + delta(a, b) * fraction) : mix(a, b, fraction);
    }
  }
  // A calm hour often encodes a meaningless 0°/0 s. Don't sweep through
  // north or create an artificial short-period partition as it fades.
  for (const key of partitions) {
    const h = d[key + '_height'];
    if (h?.[i] !== 0 && h?.[i + 1] !== 0) continue;
    const j = h[i] > 0 ? i : i + 1;
    for (const field of ['_direction', '_period']) {
      if (finite(result[key + field])) result[key + field] = d[key + field][j];
    }
  }
}

// Use the most resolved *single* partition forecast. A second forecast of
// the same sea is not a second swell. Totals still use the full ensemble.
export function waveSystems(rows) {
  let best = { systems: [], systemSource: null };
  let score = 0;
  for (const { sea, name } of rows) {
    if (!sea || !valid(sea.wave_height, sea.wave_period, sea.wave_direction)) continue;
    const systems = [];
    let rank = 0;
    for (const key of partitions) {
      const height = sea[key + '_height'],
        period = sea[key + '_period'],
        from = sea[key + '_direction'];
      if (!valid(height, period, from)) continue;
      const wind = key === 'wind_wave';
      rank += wind ? 1 : 2;
      systems.push({ wind, height, period, from: wrap(from), ...waveEnergy(height, period) });
    }
    if (rank > score) {
      best = { systems, systemSource: name };
      score = rank;
    }
  }
  return best;
}

// Directional distribution of the ensemble's incident flux. Each system
// receives a fraction, never an additional wave height. Exclude landward
// sources before comparing the two largest contributions at this break.
export function incidentSystems(systems, normal) {
  const total = systems.reduce((sum, s) => sum + s.power, 0);
  const rays = systems
    .map(system => {
      const incidence = delta(normal, system.from) * DEG;
      const direct = Math.abs(incidence) < Math.PI / 2 ? Math.cos(incidence) : 0;
      const weight = total > 0 ? (system.power / total) * direct : 0;
      return { ...system, incidence, weight };
    })
    .sort((a, b) => b.weight - a.weight);
  const reception = rays.reduce((sum, r) => sum + r.weight, 0);
  for (const ray of rays) ray.share = reception ? ray.weight / reception : 0;
  return { rays, reception };
}

export function crossingOf(rays) {
  const [a, b] = rays;
  if (!b || b.share < 0.01) return null;
  const angle = Math.abs(delta(a.from, b.from));
  const nearAngle = finite(a.nearFrom) && finite(b.nearFrom) ? Math.abs(delta(a.nearFrom, b.nearFrom)) : null;
  return { angle, nearAngle, secondaryFrom: b.from, share: b.share };
}
