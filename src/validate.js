import { HOUR, windowFor } from './dates.js';

const limits = {
  wave_height:[0,40,'m'], wave_period:[1,36,'s'], wave_direction:[0,360,'°'],
  wind_speed_10m:[0,110,'m/s'], wind_direction_10m:[0,360,'°'],
  sea_level_height_msl:[-15,15,'m'], sea_surface_temperature:[-3,45,'°C']
};
function assert(condition, message) {
  if (!condition) throw Error(message);
}
export function checkHourly(id, data, {start,end}, required) {
  const values = data?.hourly, dates = values?.time;
  assert(data?.utc_offset_seconds === 0 && Array.isArray(dates), id + ': need GMT hourly data');
  const times = dates.map(date => Date.parse(date + 'Z'));
  assert(times[0] <= start && times.at(-1) >= end &&
    times.every((t,i) => Number.isFinite(t) && (!i || t - times[i-1] === HOUR)), id + ': incomplete time axis');
  for (const [field, samples] of Object.entries(values)) {
    if (field === 'time') continue;
    assert(Array.isArray(samples) && samples.length === times.length &&
      samples.every(v => v === null || Number.isFinite(v)), id + ': invalid ' + field);
  }
  for (const field of required) {
    const [min,max,unit] = limits[field];
    const samples = values[field];
    assert(data.hourly_units[field] === unit, id + ': expected ' + unit + ' for ' + field);
    assert(samples?.every(v => v === null || (v >= min && v <= max)), id + ': check range of ' + field);
    assert(samples.some(Number.isFinite), id + ': no ' + field);
  }
  return times.map((t,i) => [t,required.every(field => Number.isFinite(values[field][i]))]);
}
export function checkBundle(catalogue, index, payloads) {
  assert(index.version === 1 && /^\d{4}-\d{2}-\d{2}$/.test(index.day), 'Wrong index format');
  assert(Number.isFinite(Date.parse(index.fetchedAt)), 'Invalid retrieval time');
  const range = windowFor(index.day);
  const known = new Set([...catalogue.models.flatMap(m => [m.id+'-waves',m.id+'-weather']),...catalogue.feeds.map(f=>f.id)]);
  for (const [id, source] of Object.entries(index.sources)) {
    assert(known.has(id) && payloads[id], 'Unexpected or missing payload ' + id);
    assert(Object.values(catalogue.apis).includes(source.url.split('?')[0]) &&
      Number.isFinite(Date.parse(source.fetchedAt)), 'Source metadata invalid for ' + id);
  }
  for (const [kind, fields] of Object.entries({
    waves: ['wave_height','wave_period','wave_direction'],
    weather: ['wind_speed_10m','wind_direction_10m']
  })) {
    const counts = new Map();
    for (const model of catalogue.models) {
      const id = model.id + '-' + kind;
      if (!index.sources[id]) continue;
      for (const [time,ok] of checkHourly(id,payloads[id],range,fields)) {
        if (ok) counts.set(time, (counts.get(time)||0)+1);
      }
    }
    for (let t = Math.floor(range.start/HOUR)*HOUR; t<=Math.ceil(range.end/HOUR)*HOUR; t+=HOUR) {
      assert((counts.get(t)||0) >= 2, kind + ': less than two models at ' + new Date(t).toISOString());
    }
  }
  if (index.sources.ocean) checkHourly('ocean', payloads.ocean, range, ['sea_level_height_msl','sea_surface_temperature']);
  if (index.sources.metno) assert(payloads.metno.properties?.timeseries?.length > 0, 'Invalid MET Norway data');
  if (index.sources.gdacs) assert(Array.isArray(payloads.gdacs.features), 'Invalid GDACS feed');
}
