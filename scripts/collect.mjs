// Intake only. Preserve the providers' numbers, time arrays, units and nulls.
// No blending, time conversion of samples or surf calculations in this script.
import { readFile, writeFile, mkdir, rename, mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { localDay } from '../src/dates.js';
import { queries } from '../src/requests.js';
import { checkBundle } from '../src/validate.js';

// New Node releases can use the runner's standard proxy configuration
// without asking the agent to change its command or export secrets.
if ((process.env.HTTPS_PROXY || process.env.https_proxy) && process.env.NODE_USE_ENV_PROXY !== '0') {
  http.setGlobalProxyFromEnv?.();
}
const dir = fileURLToPath(new URL('../data/', import.meta.url));
const catalogue = JSON.parse(await readFile(join(dir, 'sources.json'), 'utf8'));
const start = Date.now();
const day = localDay(start);
const jobs = queries(catalogue, day, start);
const agent = 'AhangamaSurf/1.0 (+https://github.com/d0lfin/surf)';

async function download({ id, url }) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': agent, Accept: 'application/json' },
        signal: AbortSignal.timeout(30000),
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

const index = { version: 1, day, startedAt: new Date(start).toISOString(), sources: {}, unavailable: [] };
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
  await mkdir(target, { recursive: true });
  for (const { id } of jobs) {
    if (index.sources[id]) await rename(join(stage, id + '.json'), join(target, id + '.json'));
    else await rm(join(target, id + '.json'), { force: true });
  }
  await rename(join(stage, 'index.json'), join(target, 'index.json'));
  console.log('Saved forecast for', day, 'Asia/Colombo');
} finally {
  await rm(stage, { recursive: true, force: true });
}
