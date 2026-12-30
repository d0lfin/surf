import { HOUR, localDay, windowFor } from './dates.js';
import { queries } from './requests.js';

const limits = {
  wave_height: [0, 40, 'm'],
  wave_period: [1, 36, 's'],
  wave_direction: [0, 360, '°'],
  wind_speed_10m: [0, 110, 'm/s'],
  wind_direction_10m: [0, 360, '°'],
  wind_gusts_10m: [0, 160, 'm/s'],
  temperature_2m: [-50, 65, '°C'],
  cloud_cover: [0, 100, '%'],
  weather_code: [0, 99, 'wmo code'],
  pressure_msl: [800, 1150, 'hPa'],
  precipitation: [0, 600, 'mm'],
  sea_level_height_msl: [-15, 15, 'm'],
  sea_surface_temperature: [-3, 45, '°C'],
  ocean_current_velocity: [0, 55, 'km/h'],
  ocean_current_direction: [0, 360, '°'],
};
function assert(condition, message) {
  if (!condition) throw Error(message);
}

export function checkHourly(id, data, { start, end }, required, fields = required) {
  const values = data?.hourly,
    dates = values?.time;
  assert(
    data?.utc_offset_seconds === 0 && Array.isArray(dates) && data?.hourly_units?.time === 'iso8601',
    id + ': need GMT hourly data'
  );
  const times = dates.map(date => Date.parse(date + 'Z'));
  assert(
    times[0] <= start &&
      times.at(-1) >= end &&
      times.every((t, i) => Number.isFinite(t) && t % HOUR === 0 && (!i || t - times[i - 1] === HOUR)),
    id + ': incomplete time axis'
  );
  for (const field of fields) {
    const samples = values[field];
    assert(
      Array.isArray(samples) &&
        samples.length === times.length &&
        samples.every(v => v === null || Number.isFinite(v)),
      id + ': invalid ' + field
    );
    if (!samples.some(Number.isFinite)) {
      // Some wave products do not publish partitions or a spectral peak.
      assert(!required.includes(field), id + ': no ' + field);
      continue;
    }
    const base = field
      .replace(/^(?:(?:secondary_|tertiary_)?swell_|wind_)wave_/, 'wave_')
      .replace('peak_period', 'period');
    const [lo, max, unit] = limits[base] ?? [];
    const min = base === 'wave_period' && !required.includes(field) ? 0 : lo;
    assert(unit && data.hourly_units[field] === unit, id + ': expected ' + unit + ' for ' + field);
    assert(
      samples.every(v => v === null || (v >= min && v <= max)),
      id + ': check range of ' + field
    );
  }
  return times.map((t, i) => [t, required.every(field => Number.isFinite(values[field][i]))]);
}

export function sourcePlan(catalogue, index) {
  assert(index.version === 1 && /^\d{4}-\d{2}-\d{2}$/.test(index.day), 'Wrong index format');
  const fetched = Date.parse(index.fetchedAt);
  const start = Date.parse(index.startedAt ?? index.fetchedAt);
  assert(
    Number.isFinite(fetched) && Number.isFinite(start) && start <= fetched && localDay(start) === index.day,
    'Invalid retrieval time or local day'
  );
  const range = windowFor(index.day);
  const expected = new Map(queries(catalogue, index.day, start).map(job => [job.id, job.url]));
  return { range, expected, start, fetched };
}

// Validate each feed the same way in the browser and in the collector. Only
// the collector mandates two independent models per field before publication.
export function checkSource(catalogue, index, plan, id, data) {
  const { start, fetched, expected, range } = plan;
  const source = index.sources?.[id];
  assert(source && expected.has(id) && data, 'Unexpected or missing payload ' + id);
  const ts = Date.parse(source.fetchedAt);
  assert(
    ts <= fetched && (!index.startedAt || ts >= start) && source.url === expected.get(id),
    'Source metadata invalid for ' + id
  );
  if (id === 'gdacs') {
    assert(
      data.type === 'FeatureCollection' &&
        Array.isArray(data.features) &&
        data.features.every(f => f?.properties && Array.isArray(f.geometry?.coordinates)),
      'Invalid GDACS feed'
    );
    return;
  }
  if (id === 'metno') {
    const { timeseries, meta } = data.properties ?? {};
    const [lon, lat] = data.geometry?.coordinates ?? [];
    const site = catalogue.locations.land;
    assert(
      Math.abs(lat - site.latitude) < 0.02 &&
        Math.abs(lon - site.longitude) < 0.02 &&
        meta?.units?.wind_speed === 'm/s' &&
        meta.units.wind_from_direction === 'degrees' &&
        timeseries?.length > 0 &&
        timeseries.every(row => Number.isFinite(Date.parse(row.time)) && row.data?.instant?.details),
      'Invalid MET Norway data'
    );
    return;
  }
  const kind = id === 'ocean' ? 'ocean' : id.endsWith('-weather') ? 'weather' : 'waves';
  const loc = catalogue.locations[kind === 'weather' ? 'land' : 'sea'];
  assert(
    Number.isFinite(data.latitude) &&
      Number.isFinite(data.longitude) &&
      Math.abs(data.latitude - loc.latitude) < 0.55 &&
      Math.abs(data.longitude - loc.longitude) < 0.55,
    'Unexpected model grid point for ' + id
  );
  const required = {
    waves: ['wave_height', 'wave_period', 'wave_direction'],
    weather: ['wind_speed_10m', 'wind_direction_10m'],
    ocean: ['sea_level_height_msl', 'sea_surface_temperature'],
  };
  return checkHourly(id, data, range, required[kind], catalogue.fields[kind]);
}

export function checkBundle(catalogue, index, payloads) {
  const plan = sourcePlan(catalogue, index);
  const { range, expected } = plan;
  assert(
    Array.isArray(index.unavailable) &&
      new Set(index.unavailable).size === index.unavailable.length &&
      index.unavailable.every(id => expected.has(id) && !index.sources[id]),
    'Invalid unavailable list'
  );
  for (const id of expected.keys()) {
    assert(index.sources[id] || index.unavailable.includes(id), 'Unaccounted source ' + id);
  }
  const samples = new Map();
  for (const id of Object.keys(index.sources)) {
    samples.set(id, checkSource(catalogue, index, plan, id, payloads[id]));
  }
  for (const kind of ['waves', 'weather']) {
    const counts = new Map();
    for (const model of catalogue.models) {
      const hours = samples.get(model.id + '-' + kind);
      if (!hours) continue;
      for (const [i, [time, ok]] of hours.entries()) {
        if (!ok) continue;
        counts.set(time, (counts.get(time) || 0) + 1);
        // A half hour needs both neighbours from the very same model.
        if (hours[i + 1]?.[1]) counts.set(time + HOUR / 2, (counts.get(time + HOUR / 2) || 0) + 1);
      }
    }
    for (let t = range.start; t <= range.end; t += HOUR / 2) {
      assert((counts.get(t) || 0) >= 2, kind + ': less than two models at ' + new Date(t).toISOString());
    }
  }
}
