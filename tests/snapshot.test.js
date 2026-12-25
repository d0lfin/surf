import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { checkBundle } from '../src/validate.js';
import { HOUR, windowFor } from '../src/dates.js';
import { makeForecast } from '../src/forecast.js';
import { BOTTOMS, SIDES, breakAt, prepareSpot } from '../src/break.js';
import { groundData } from '../src/scene/ground.js';
import { localSurface } from '../src/scene/ocean.js';
import { Viewport } from '../src/scene/camera.js';

const read = path => readFileSync(new URL('../data/' + path, import.meta.url));
const json = path => JSON.parse(read(path + '.json'));
const grid = key => read('map/' + key + '.bin');
const catalogue = json('sources'),
  index = json('forecast/index');
const data = Object.fromEntries(Object.keys(index.sources).map(id => [id, json('forecast/' + id)]));
const forecast = makeForecast(catalogue, data);
const depth = grid('depth');
const spots = json('spots').map(s => prepareSpot(s, depth));
const shore = gunzipSync(grid('shore'));
const terrain = groundData(json('map/local'), grid('hills'), depth, shore);
const { start, end } = windowFor(index.day);

test('committed JSON files retain provider data and units', () => {
  checkBundle(catalogue, index, data);
  const used = Object.keys(data).find(id => id.endsWith('-waves'));
  const d = structuredClone(data);
  d[used].hourly_units.wave_height = 'ft';
  assert.throws(() => checkBundle(catalogue, index, d), /expected m/);
  const bad = structuredClone(data);
  bad[used].hourly.time[1] = bad[used].hourly.time[0];
  assert.throws(() => checkBundle(catalogue, index, bad), /incomplete time axis/);
  assert.ok(catalogue.directory.length >= 20);
  assert.ok(catalogue.directory.every(site => site.url.startsWith('https://') && site.use));
});

test('each half-hour across 11 local days supports all stations, including zero and null cases', () => {
  let total = 0;
  let min = Infinity,
    max = 0;
  for (let t = start; t <= end; t += HOUR / 2) {
    const weather = forecast.at(t);
    assert.ok(weather.waveCount >= 1 && weather.windCount >= 1, new Date(t).toISOString());
    for (const spot of spots) {
      const w = breakAt(spot, weather);
      for (const field of [
        'height',
        'frequency',
        'period',
        'x',
        'z',
        'length',
        'speed',
        'from',
        'toward',
        'steep',
        'chop',
        'depth',
      ]) {
        assert.ok(Number.isFinite(w[field]), spot.id + '/' + field);
      }
      assert.ok(w.height >= 0 && w.chop <= 1);
      assert.ok(terrain.distance(w.x, w.z) > 0, 'breaker on land at ' + spot.id);
      if (w.surfers) {
        assert.ok(w.height >= 0.37 && w.height <= 3.8);
        assert.ok(w.period > 0 && w.length > 0 && w.speed > 0);
        assert.ok(Number.isFinite(localSurface(w, 10, 5, 45)));
      }
      min = Math.min(min, w.height);
      max = Math.max(max, w.height);
      total++;
    }
  }
  assert.equal(total, 528 * spots.length);
  assert.ok(max > min);
});

test('the card resolves to source samples without fabricating a minute-level reading', () => {
  const t = start + 33.5 * HOUR;
  const raw = forecast.rawAt(t);
  for (const row of raw.rows) {
    if (row.sea) {
      const original = data[row.id + '-waves'].hourly;
      const i = original.time.indexOf(new Date(t).toISOString().slice(0, 16));
      assert.ok(i >= 0);
      assert.equal(row.sea.time, t);
      assert.equal(row.sea.wave_height, original.wave_height[i]);
      assert.equal(row.sea.wave_period, original.wave_period[i]);
    }
    if (row.air) {
      const original = data[row.id + '-weather'].hourly;
      const i = original.time.indexOf(new Date(t).toISOString().slice(0, 16));
      assert.equal(row.air.wind_speed_10m, original.wind_speed_10m[i]);
    }
  }
});

test('the island, local shore and all 23 named surf stations have valid geometry', () => {
  assert.equal(shore.length, 3584 * 2048);
  assert.equal(grid('relief').length, 541 * 841);
  assert.equal(depth.length, 449 * 257);
  assert.equal(grid('hills').length, 449 * 257);
  assert.ok(json('map/island').rings.length > 100);
  assert.equal(new Set(spots.map(s => s.id)).size, spots.length);
  const west = spots.find(s => s.id === 'south-beach');
  assert.match(west.also, /Kathaluwa West Beach/);
  assert.match(west.also, /The South Beach/);
  assert.equal(west.bottom, 'deep');
  assert.ok(spots.some(s => s.name === 'Kathaluwa Left' && s.lon > west.lon));
  assert.equal(spots.length, 23);
  const preset = Viewport.prototype.preset;
  for (const s of spots) {
    assert.ok(BOTTOMS[s.bottom] && SIDES[s.side]);
    assert.ok(terrain.distance(s.x, s.z) > 0);
    assert.ok(Math.abs(terrain.distance(s.x, terrain.coast(s.x))) < 5);
    for (const camera of ['coast', 'beach', 'road', 'surf', 'wave']) {
      const v = preset.call({ width: 390, height: 844 }, camera, s, terrain);
      assert.ok(Object.values(v).every(Number.isFinite), s.id + ' ' + camera);
    }
    for (const url of Object.values(s.links)) assert.ok(url.startsWith('https://'));
  }
});

test('collection rejects wrong model labels, inconsistent inventories and undeclared failures', () => {
  const tampered = structuredClone(index);
  const known = Object.keys(data).find(id => id.endsWith('-waves'));
  tampered.sources[known].url = tampered.sources[known].url.replace('models=', 'models=wrong-');
  assert.throws(() => checkBundle(catalogue, tampered, data), /metadata invalid/);
  const missing = structuredClone(index);
  delete missing.sources[known];
  assert.throws(() => checkBundle(catalogue, missing, data), /Unaccounted source/);
  const duplicate = structuredClone(index);
  duplicate.unavailable.push(known);
  assert.throws(() => checkBundle(catalogue, duplicate, data), /unavailable/);
});

test('coverage checks reject disjoint sources on neighbouring hours', () => {
  const adjacent = structuredClone(data);
  const ids = Object.keys(data).filter(id => id.endsWith('-waves'));
  const hour = Math.ceil(start / HOUR) * HOUR + HOUR;
  ids.forEach((id, i) => {
    const rows = adjacent[id].hourly;
    const pos = rows.time.indexOf(new Date(hour).toISOString().slice(0, 16));
    rows.wave_height[i < 2 ? pos : pos + 1] = null;
  });
  assert.throws(() => checkBundle(catalogue, index, adjacent), /less than two models/);
});

test('the 11-day comparison keeps the clock and agrees with the active spot', async () => {
  const { compareDays } = await import('../src/ui/comparison.js');
  const { localTime, localDay } = await import('../src/dates.js');
  for (const t of [start, start + 6 * HOUR + 15 * 60000, start + 222.5 * HOUR, end]) {
    const values = compareDays(index.day, t, spots[0], forecast);
    assert.equal(values.length, 11);
    assert.equal(values.find(v => v.at === t).height, breakAt(spots[0], forecast.at(t)).height);
    assert.ok(values.every(v => v.at >= start && v.at <= end && localTime(v.at) === localTime(t)));
    assert.equal(new Set(values.map(v => localDay(v.at))).size, 11);
  }
});

test('a missing or invalid file degrades the browser view without editing source data', async () => {
  const { readSnapshot } = await import('../src/load.js');
  const removed = index.sources['ecmwf-waves']
    ? 'ecmwf-waves'
    : Object.keys(data).find(key => key.endsWith('-waves'));
  const load = async path => {
    const id = path.slice(9, -5);
    if (id === removed) throw Error('Network error at a single file');
    if (!data[id]) throw Error(id);
    return data[id];
  };
  const partial = await readSnapshot(catalogue, index, load);
  assert.ok(partial.index.unavailable.includes(removed));
  assert.ok(!partial.data[removed]);
  assert.ok(index.sources[removed]);
  const forecast = makeForecast(catalogue, partial.data);
  assert.ok(forecast.at(start).waveCount >= 1);
  assert.ok(!forecast.rawAt(start).rows.find(r => r.id === removed.split('-')[0]).sea);
  const windOnly = await readSnapshot(catalogue, index, path => {
    if (path.endsWith('-waves.json')) throw Error('Marine rows unavailable');
    return load(path);
  });
  const w = makeForecast(catalogue, windOnly.data).at(start);
  assert.equal(w.waveCount, 0);
  assert.equal(breakAt(spots[0], w).windOnly, true);
  await assert.rejects(
    readSnapshot(catalogue, index, async () => {
      throw Error('Offline');
    }),
    /загрузить ряды/
  );
});

test('the first view fits the local coastline, and long flights never outrun the island surface', async () => {
  const { islandScale } = await import('../src/scene/camera.js');
  const { DEG, ROT } = await import('../src/geo.js');
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [1280, 720],
    [844, 390],
  ]) {
    const camera = Object.assign(Object.create(Viewport.prototype), { width, height });
    const close = camera.home();
    const far = camera.island();
    assert.equal(islandScale(close, width / height), false, width + 'x' + height);
    assert.equal(islandScale(far, width / height), true);
    camera.view = { ...far };
    camera.target = close;
    camera.flight = { from: far, start: 0, ms: 1000 };
    let previous = far.range + 1;
    for (let i = 0; i <= 1000; i += 10) {
      camera.step(i);
      const { x, z, range } = camera.view;
      assert.ok(range <= previous + 1e-8);
      // The target stays inside the narrowing view during a zoom across scales.
      assert.ok(Math.hypot(x - close.x, z - close.z) < range * 0.4);
      previous = range;
    }
    assert.ok(Math.abs(camera.view.z - close.z) < 1e-7);
    const heading = 213;
    const wave = { x: spots[0].x, z: spots[0].z, from: heading };
    const left = camera.preset('wave', { ...wave, side: 'left' }, terrain);
    const right = camera.preset('wave', { ...wave, side: 'right' }, terrain);
    assert.ok(Math.abs((left.yaw + right.yaw) / 2 - (heading * DEG - ROT - Math.PI)) < 1e-7);
  }
  assert.equal(
    islandScale({ ...Viewport.prototype.home.call({ width: 1440, height: 900 }), range: 6000 }, 1.6),
    true
  );
});

test('browser and collector both ignore a response from the wrong region', async () => {
  const { readSnapshot } = await import('../src/load.js');
  const id = Object.keys(data).find(key => key.endsWith('-weather'));
  const otherRegion = { ...data, [id]: { ...data[id], latitude: 51, longitude: 10 } };
  const partial = await readSnapshot(catalogue, index, async path => otherRegion[path.slice(9, -5)]);
  assert.ok(partial.index.unavailable.includes(id));
  assert.equal(partial.data[id], undefined);
  assert.throws(() => checkBundle(catalogue, index, otherRegion), /Unexpected model grid point/);
});
