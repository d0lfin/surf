import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Replay the checked-in responses in a sandbox. No network use, no dependence
// on today's date or the time zone of the machine doing the daily update.
const replay = `
import {readFileSync, existsSync} from 'node:fs';
import {queries} from './src/requests.js';
const get = file => JSON.parse(readFileSync(file, 'utf8'));
const manifest = get('fixture/index.json');
const started = Date.parse(manifest.startedAt ?? manifest.fetchedAt);
const plan = queries(get('data/sources.json'), manifest.day, started);
globalThis.Date = class extends Date {
  constructor(...args){ super(...(args.length ? args : [started])); }
  static now(){ return started; }
};
globalThis.fetch = async (url, opts) => {
  const job = plan.find(item => item.url === url);
  if (!job || !opts.headers['User-Agent']) throw Error('Unexpected request');
  const file = 'fixture/' + job.id + '.json';
  if (!existsSync(file) || (process.env.DROP && job.id.endsWith(process.env.DROP))) {
    return new Response('Test provider unavailable', {status: 403});
  }
  return new Response(readFileSync(file));
};
`;

test('daily intake keeps raw payloads, protects the last valid snapshot and gates partial publication', t => {
  const root = mkdtempSync(join(tmpdir(), 'surf-intake-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = name => join(root, name);
  const target = name => file('data/forecast/' + name);
  const read = name => readFileSync(target(name), 'utf8');
  const index = () => JSON.parse(read('index.json'));
  for (const folder of ['data', 'src', 'scripts']) mkdirSync(file(folder));
  for (const path of [
    'scripts/collect.mjs',
    'src/requests.js',
    'src/dates.js',
    'src/validate.js',
    'package.json',
    'data/sources.json',
  ]) {
    cpSync(new URL('../' + path, import.meta.url), file(path));
  }
  cpSync(new URL('../data/forecast/', import.meta.url), file('fixture'), { recursive: true });
  // Even a day when GDACS is down must exercise both adding and removing it.
  if (!existsSync(file('fixture/gdacs.json'))) {
    writeFileSync(file('fixture/gdacs.json'), JSON.stringify({ type: 'FeatureCollection', features: [] }));
  }
  writeFileSync(file('replay.mjs'), replay);
  function collect(drop, partial = false) {
    return spawnSync(
      process.execPath,
      ['--import', './replay.mjs', 'scripts/collect.mjs', ...(partial ? ['--allow-partial'] : [])],
      {
        cwd: root,
        env: { ...process.env, DROP: drop },
        encoding: 'utf8',
        timeout: 15000,
      }
    );
  }
  const success = collect('', true);
  assert.equal(success.status, 0, success.stderr);
  const before = index();
  assert.ok(before.sources.gdacs);
  for (const id of Object.keys(before.sources)) {
    assert.equal(read(id + '.json'), readFileSync(file('fixture/' + id + '.json'), 'utf8'));
  }
  const snapshot = () => Object.fromEntries(readdirSync(target('')).map(name => [name, read(name)]));
  const baseline = snapshot();
  const fail = collect('gdacs');
  assert.match(fail.stderr, /HTTP 403/);
  assert.match(fail.stderr, /Previous files kept/);
  assert.notEqual(fail.status, 0);
  assert.deepEqual(snapshot(), baseline);

  const missing = collect('-waves', true);
  assert.match(missing.stderr, /waves: less than two models/);
  assert.notEqual(missing.status, 0);
  assert.deepEqual(snapshot(), baseline);

  const partial = collect('gdacs', true);
  assert.equal(partial.status, 0, partial.stderr);
  assert.equal(existsSync(target('gdacs.json')), false);
  assert.ok(index().unavailable.includes('gdacs'));
  assert.ok(!index().sources.gdacs);
  assert.deepEqual(readdirSync(file('data')).sort(), ['forecast', 'sources.json']);
});
