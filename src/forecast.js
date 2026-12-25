import { delta, DEG, mix, wrap } from './geo.js';
import { HOUR, DAY } from './dates.js';

const finite = Number.isFinite;
const mean = xs => (xs.length ? xs.reduce((sum, n) => sum + n, 0) / xs.length : null);
export function direction(degrees, weights = []) {
  let x = 0,
    z = 0;
  degrees.forEach((a, i) => {
    if (finite(a)) {
      x += Math.sin(a * DEG) * (weights[i] ?? 1);
      z += Math.cos(a * DEG) * (weights[i] ?? 1);
    }
  });
  return Math.hypot(x, z) < 1e-8 ? null : wrap(Math.atan2(x, z) / DEG);
}

// All Open-Meteo dates in the bundle are explicitly requested in GMT.
// Keep the nearest *unmodified* sample for the source table.
export function sample(data, time, interpolate = true) {
  const d = data?.hourly;
  if (!d || data.utc_offset_seconds !== 0) return null;
  const step = (time - Date.parse(d.time[0] + 'Z')) / HOUR;
  if (step < 0 || step > d.time.length - 1) return null;
  const i = interpolate ? Math.floor(step) : Math.round(step);
  const fraction = interpolate ? step - i : 0;
  const result = { time: Date.parse(d.time[i] + 'Z') };
  for (const [k, v] of Object.entries(d)) {
    if (k === 'time') continue;
    const a = v[i],
      b = v[i + 1];
    if (!fraction || k === 'weather_code') result[k] = fraction >= 0.5 ? b : a;
    else if (!finite(a) || !finite(b)) result[k] = null;
    else result[k] = k.includes('direction') ? wrap(a + fraction * delta(a, b)) : mix(a, b, fraction);
  }
  return result;
}

function readModels(catalogue, data, at, interpolate) {
  return catalogue.models.map(model => {
    const sea = sample(data[model.id + '-waves'], at, interpolate);
    const air = sample(data[model.id + '-weather'], at, interpolate);
    return { ...model, sea, air };
  });
}

// Fetch-limited, deep-water SMB estimate for the local wind sea only.
// This is an emergency fallback. A wind measurement cannot recover distant swell.
export function windSea(speed, fetchM) {
  if (!(speed > 0) || !(fetchM > 0)) return { height: 0, period: 0 };
  const u = Math.min(45, speed),
    g = 9.81,
    f = (g * fetchM) / (u * u);
  return {
    height: ((0.283 * u * u) / g) * Math.tanh(0.0125 * f ** 0.42),
    period: ((7.54 * u) / g) * Math.tanh(0.077 * f ** 0.25),
  };
}

export function combineModels(rows) {
  const seas = rows
    .map(r => r.sea)
    .filter(
      d => d && finite(d.wave_height) && d.wave_height >= 0 && d.wave_period > 0 && finite(d.wave_direction)
    );
  const air = rows.map(r => r.air).filter(d => d && finite(d.wind_speed_10m) && finite(d.wind_direction_10m));
  const avg = (group, key) => mean(group.map(d => d[key]).filter(finite));
  const energy = seas.map(d => d.wave_height ** 2);
  const total = energy.reduce((a, b) => a + b, 0);
  const swells = seas.filter(
    d => d.swell_wave_height > 0 && d.swell_wave_period > 0 && finite(d.swell_wave_direction)
  );
  const rms = (group, key) => Math.sqrt(mean(group.map(d => d[key] ** 2)) ?? 0);
  const wind = avg(air, 'wind_speed_10m');
  const windFrom = direction(
    air.map(d => d.wind_direction_10m),
    air.map(d => d.wind_speed_10m)
  );
  const weather = air.map(d => d.weather_code).filter(finite);
  const modes = new Map(weather.map(v => [v, weather.filter(w => w === v).length]));
  const mode = [...modes].sort((a, b) => b[1] - a[1])[0]?.[0];
  const gusts = air.map(d => d.wind_gusts_10m).filter(finite);
  const waveFrom =
    direction(
      seas.map(d => d.wave_direction),
      energy
    ) ?? seas[0]?.wave_direction;
  const period = total ? seas.reduce((p, d, i) => p + energy[i] * d.wave_period, 0) / total : null;
  return {
    height: seas.length ? rms(seas, 'wave_height') : null,
    period,
    waveFrom,
    swellHeight: swells.length ? rms(swells, 'swell_wave_height') : null,
    swellPeriod: avg(swells, 'swell_wave_period'),
    swellFrom: direction(
      swells.map(d => d.swell_wave_direction),
      swells.map(d => d.swell_wave_height ** 2)
    ),
    wind,
    windFrom,
    gust: gusts.length ? Math.max(...gusts) : null,
    temperature: avg(air, 'temperature_2m'),
    cloud: avg(air, 'cloud_cover'),
    weather: mode,
    stormModels: weather.filter(c => c >= 95).length,
    codeCount: weather.length,
    waveCount: seas.length,
    windCount: air.length,
    spread: seas.length ? Math.max(...energy) ** 0.5 - Math.min(...energy) ** 0.5 : null,
  };
}

function regionalStorms(events, at) {
  return (events?.features ?? [])
    .filter(f => {
      const [lon, lat] = f.geometry?.coordinates ?? [];
      const p = f.properties;
      if (p?.eventtype !== 'TC' || !finite(lon) || !finite(lat)) return false;
      const from = Date.parse(p.fromdate),
        to = Date.parse(p.todate);
      // Wide regional context, not a local landfall prediction.
      return (
        lon >= 50 &&
        lon <= 105 &&
        lat >= -10 &&
        lat <= 28 &&
        (!finite(from) || at >= from) &&
        (!finite(to) || at <= to + DAY)
      );
    })
    .map(f => String(f.properties.name));
}

export function makeForecast(catalogue, data) {
  const msl = mean(data.ocean?.hourly?.sea_level_height_msl?.filter(finite) ?? []);
  const metno = (data.metno?.properties?.timeseries ?? []).map(d => ({
    time: Date.parse(d.time),
    ...d.data.instant.details,
  }));
  function at(time) {
    const ensemble = combineModels(readModels(catalogue, data, time, true));
    const ocean = sample(data.ocean, time);
    const level = ocean?.sea_level_height_msl;
    return {
      ...ensemble,
      time,
      level,
      tide: finite(level) && finite(msl) ? level - msl : 0,
      waterTemp: ocean?.sea_surface_temperature,
      storms: regionalStorms(data.gdacs, time),
    };
  }
  function rawAt(time) {
    const nearest = Math.round(time / HOUR) * HOUR;
    const met = metno.find(d => d.time === nearest);
    return { rows: readModels(catalogue, data, time, false), ocean: sample(data.ocean, time, false), met };
  }
  return { at, rawAt };
}
