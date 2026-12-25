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
