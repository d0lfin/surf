import test from 'node:test';
import assert from 'node:assert/strict';
import { combineModels, direction, sample, windSea } from '../src/forecast.js';
import { breakAt, BOTTOMS, dispersion, RIDER_HEIGHT } from '../src/break.js';
import { axisFor, shape, localSurface } from '../src/scene/ocean.js';
import { ROT, delta, project, unproject } from '../src/geo.js';
import { HOUR } from '../src/dates.js';

const near = (v, expected, tol = 1e-6) => assert.ok(Math.abs(v - expected) < tol, v + ' ≠ ' + expected);
const reef = {
  normal: 200,
  bottom: 'reef',
  side: 'left',
  shelfSlope: 0.016,
  exposure: 0.98,
  width: 132,
  x: 0,
  z: 100,
};
const weather = { waveFrom: 224, wind: 2, windFrom: 15, period: 12, height: 1.6, tide: 0 };

test('geographic coordinates and compass bearings round-trip in coastal metres', () => {
  for (const [lon, lat] of [
    [80.33686, 5.98124],
    [80.34753, 5.9765],
    [80.42, 5.963],
    [80.015, 9.663],
  ]) {
    const xy = project(lon, lat);
    const stored = unproject(xy.x, xy.z);
    near(stored[0], lon);
    near(stored[1], lat);
  }
  const n = axisFor(0),
    e = axisFor(90);
  near(n.x, -Math.sin(ROT));
  near(n.z, -Math.cos(ROT));
  near(e.x, Math.cos(ROT));
  near(e.z, -Math.sin(ROT));
  near(axisFor(202).z, 1);
});

test('direction interpolation crosses north, missing data stays missing', () => {
  const sea = {
    utc_offset_seconds: 0,
    hourly: {
      time: ['2026-01-01T00:00', '2026-01-01T01:00'],
      wave_height: [1, 3],
      wave_direction: [350, 10],
      swell_wave_height: [1, null],
    },
  };
  const start = Date.parse(sea.hourly.time[0] + 'Z');
  near(sample(sea, start + HOUR / 2).wave_direction, 0);
  assert.equal(sample(sea, start + HOUR / 2).swell_wave_height, null);
  assert.equal(sample(sea, start + HOUR / 2, false).wave_height, 3);
  assert.equal(sample(sea, start + HOUR / 4, false).wave_height, 1);
  assert.equal(sample(sea, start - HOUR), null);
  near(delta(0, direction([358, 2])), 0);
  assert.equal(direction([0, 180]), null);
});

test('wave energy weights periods, wind uses only complete wind records', () => {
  const rows = [
    {
      sea: { wave_height: 1, wave_period: 10, wave_direction: 0 },
      air: { wind_speed_10m: 6, wind_direction_10m: 0, wind_gusts_10m: 11 },
    },
    {
      sea: { wave_height: 3, wave_period: 20, wave_direction: 0 },
      air: { wind_speed_10m: 2, wind_direction_10m: 180 },
    },
    {
      sea: { wave_height: null, wave_period: 2, wave_direction: 12 },
      air: { wind_speed_10m: 4, wind_direction_10m: null },
    },
  ];
  const f = combineModels(rows);
  near(f.height, Math.sqrt(5));
  near(f.period, 19);
  near(f.waveFrom, 0);
  near(f.wind, 4);
  near(f.gust, 11);
  near(f.windFrom, 0);
  assert.equal(f.windCount, 2);
  assert.equal(f.waveCount, 2);
  assert.equal(f.swellHeight, null);
});

test('dispersion equation and shallow/deep water limits', () => {
  for (const depth of [0.06, 0.2, 1.8, 11, 45, 1500]) {
    for (const period of [3, 9, 16, 24]) {
      const { length, phaseSpeed, groupSpeed } = dispersion(period, depth);
      const k = (2 * Math.PI) / length;
      near(9.81 * k * Math.tanh(k * depth), ((2 * Math.PI) / period) ** 2);
      near(phaseSpeed * period, length);
      assert.ok(groupSpeed > 0 && groupSpeed <= phaseSpeed);
      if (depth === 1500) near(groupSpeed / phaseSpeed, 0.5, 0.0001);
      if (depth === 0.06 && period === 24) near(phaseSpeed, Math.sqrt(9.81 * depth), 0.001);
    }
  }
});

test('shoaling is depth limited and the ray bends toward the local normal', () => {
  for (const bottom of Object.keys(BOTTOMS)) {
    const wave = breakAt({ ...reef, bottom }, weather);
    near(wave.height / wave.depth, BOTTOMS[bottom].gamma, 0.001);
    assert.ok(Math.abs(delta(reef.normal, wave.from)) < 24);
    near(Math.abs(delta(wave.from, wave.toward)), 180);
    near(wave.period * wave.frequency, 1);
    near(wave.length / wave.speed, wave.period);
    assert.equal(wave.windType, 'От берега');
    assert.equal(wave.side, 'left');
  }
  const a = breakAt(reef, weather),
    b = breakAt(reef, { ...weather, windFrom: 200, wind: 8, tide: 0.48 });
  assert.ok(a.height > b.height && a.chop < b.chop);
  assert.ok(a.x !== b.x && a.z !== b.z);
  assert.equal(b.windType, 'К берегу');
  assert.equal(breakAt(reef, { ...weather, waveFrom: 20 }).height, 0);
  assert.equal(breakAt(reef, { ...weather, stormModels: 2 }).surfers, 0);
  assert.equal(breakAt(reef, { ...weather, gust: 24 }).surfers, 0);
});

test('wind-sea fallback does not fabricate swell or double count the total', () => {
  const fallback = breakAt(reef, { wind: 10, windFrom: 200 });
  assert.ok(fallback.windOnly && fallback.height > 0 && fallback.period > 0);
  assert.equal(breakAt(reef, { wind: 10, windFrom: 20 }).height, 0);
  assert.equal(breakAt(reef, {}).frequency, 0);
  assert.ok(windSea(10, 60000).height > windSea(5, 60000).height);
  assert.equal(breakAt(reef, weather).offshoreHeight, weather.height);
});

test('in metres the crest-to-trough excursion is exactly H and occurs once per period', () => {
  assert.equal(RIDER_HEIGHT, 1.75);
  for (const steep of [0, 0.16, 0.3, 0.5, 0.9, 1]) {
    let peak = -Infinity,
      trough = Infinity;
    for (let i = 0; i < 5000; i++) {
      const y = shape(i / 5000, steep);
      peak = Math.max(peak, y);
      trough = Math.min(trough, y);
    }
    near(peak - trough, 1, 1e-5);
    const wave = { ...breakAt(reef, weather), height: RIDER_HEIGHT, chop: 0, steep };
    const level = localSurface(wave, 6.1, 2.4, 0.4);
    near(localSurface(wave, 6.1, 2.4, 0.4 + wave.period), level);
    near(localSurface(wave, 6.1, 2.4 + wave.length, 0.4), level);
  }
});

test('the standing rider rig measures 1.75 m from the sole to the head', async () => {
  const { BODY } = await import('../src/scene/surfers.js');
  const standing = BODY.ankle + 2 * BODY.segment - BODY.hip + BODY.headTop;
  assert.ok(Math.abs(standing - 1.75) < 1e-10);
  assert.equal(standing, RIDER_HEIGHT);
});

test('forecast changes preserve phase after a long playback session', async () => {
  const { waveCycle, preservePhase } = await import('../src/scene/ocean.js');
  const first = { period: 8.7 },
    next = { period: 11.2 };
  for (const t of [0.7, 124.4, 1842.1, 49000]) {
    const adjusted = preservePhase(first, next, t);
    near(waveCycle(adjusted, t), waveCycle(first, t), 1e-8);
    near(waveCycle(adjusted, t + next.period) - waveCycle(adjusted, t), 1, 1e-8);
    assert.deepEqual(next, { period: 11.2 });
  }
});
