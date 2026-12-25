// Intake only. Preserve the providers' numbers, time arrays, units and nulls.
// No blending, time conversion of samples or surf calculations in this script.
import { readFile, writeFile, mkdir, rename, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { localDay, isoDay, windowFor } from '../src/dates.js';
import { checkBundle } from '../src/validate.js';

const dir = fileURLToPath(new URL('../data/', import.meta.url));
const catalogue = JSON.parse(await readFile(join(dir, 'sources.json'), 'utf8'));
const { locations, models, apis, fields, feeds } = catalogue;
const day = localDay(Date.now());
const { start, end } = windowFor(day);
const range = { start_date: isoDay(start), end_date: isoDay(end), timezone: 'GMT' };
const agent = 'AhangamaSurf/1.0 (+https://github.com/d0lfin/surf)';
const jobs = [];

function plan(id, base, params) {
  const url = new URL(base);
  if (url.protocol !== 'https:') throw Error('HTTPS required');
  url.search = new URLSearchParams(params);
  jobs.push({ id, url: url.href });
}
function meteo(id, type, model) {
  const sea = type !== 'weather';
  const {latitude, longitude} = locations[sea ? 'sea' : 'land'];
  plan(id, sea ? apis.waves : apis.weather, {
    latitude, longitude, models: model, ...range, hourly: fields[type].join(','),
    cell_selection: sea ? 'sea' : 'land',
    ...(!sea && { wind_speed_unit: 'ms' })
  });
}
for (const model of models) {
  meteo(model.id + '-waves', 'waves', model.ocean);
  meteo(model.id + '-weather', 'weather', model.air);
}
meteo('ocean', 'ocean', feeds.find(f => f.id === 'ocean').model);
plan('metno', apis.metno, { lat: locations.land.latitude, lon: locations.land.longitude, altitude: 5 });
plan('gdacs', apis.gdacs, { eventlist: 'TC', alertlevel: 'Green;Orange;Red', fromdate: range.start_date, todate: isoDay(Date.now()) });

async function download({id, url}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': agent, Accept: 'application/json' },
        signal: AbortSignal.timeout(30000)
      });
      if (!response.ok) {
        const err = new Error('HTTP ' + response.status + ' ' + (await response.text()).slice(0, 150));
        err.fatal = response.status < 500 && response.status !== 408;
        throw err;
      }
      const raw = await response.text();
      const data = JSON.parse(raw);
      if (data.error) throw Error(data.reason || 'Source error');
      console.log(id, raw.length, 'bytes');
      return { raw, data, meta: { url, fetchedAt: new Date().toISOString() } };
    } catch (error) {
      if (error.fatal || attempt === 2) throw error;
      await delay(1200 * (attempt + 1));
    }
  }
}

const index = { version: 1, day, sources: {}, unavailable: [] };
const payloads = {};
const stage = await mkdtemp(join(dir, '.collect-'));
try {
  for (const job of jobs) {
    try {
      const { raw, data, meta } = await download(job);
      payloads[job.id] = data;
      index.sources[job.id] = meta;
      await writeFile(join(stage, job.id + '.json'), raw);
    } catch (error) {
      console.error(job.id, error.message);
      index.unavailable.push(job.id);
    }
  }
  index.fetchedAt = new Date().toISOString();
  checkBundle(catalogue, index, payloads);
  if (index.unavailable.length && !process.argv.includes('--allow-partial')) {
    throw Error('Incomplete collection. Previous files kept. See docs/AGENT.md.');
  }
  await writeFile(join(stage, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  const target = join(dir, 'forecast');
  await mkdir(target, {recursive:true});
  for (const {id} of jobs) {
    if (index.sources[id]) await rename(join(stage, id+'.json'), join(target, id+'.json'));
    else await rm(join(target, id+'.json'), {force:true});
  }
  await rename(join(stage,'index.json'), join(target,'index.json'));
  console.log('Saved forecast for', day, 'Asia/Colombo');
} finally {
  await rm(stage, { recursive: true, force: true });
}
