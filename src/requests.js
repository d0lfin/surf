// The same plan drives intake and validation. No surf model runs on the agent.
import { isoDay, windowFor } from './dates.js';

export function queries(catalogue, day, at) {
  const { locations, models, apis, fields, feeds } = catalogue;
  const { start, end } = windowFor(day);
  const range = { start_date: isoDay(start), end_date: isoDay(end), timezone: 'GMT' };
  const jobs = [];
  function plan(id, base, params) {
    const url = new URL(base);
    if (url.protocol !== 'https:') throw Error('HTTPS required');
    url.search = new URLSearchParams(params);
    jobs.push({ id, url: url.href });
  }
  function meteo(id, type, model) {
    const sea = type !== 'weather';
    const { latitude, longitude } = locations[sea ? 'sea' : 'land'];
    plan(id, sea ? apis.waves : apis.weather, {
      latitude,
      longitude,
      models: model,
      ...range,
      hourly: fields[type].join(','),
      cell_selection: sea ? 'sea' : 'land',
      ...(!sea && { wind_speed_unit: 'ms' }),
    });
  }
  for (const model of models) {
    meteo(model.id + '-waves', 'waves', model.ocean);
    meteo(model.id + '-weather', 'weather', model.air);
  }
  meteo('ocean', 'ocean', feeds.find(f => f.id === 'ocean').model);
  plan('metno', apis.metno, { lat: locations.land.latitude, lon: locations.land.longitude, altitude: 5 });
  plan('gdacs', apis.gdacs, {
    eventlist: 'TC',
    alertlevel: 'Green;Orange;Red',
    fromdate: range.start_date,
    todate: isoDay(at),
  });
  return jobs;
}
