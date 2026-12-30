import test from 'node:test';
import assert from 'node:assert/strict';
import { combineModels, makeForecast, sample } from '../src/forecast.js';
import { breakAt, dispersion } from '../src/break.js';
import { waveEnergy, waveSystems, incidentSystems, crossingOf } from '../src/waves.js';
import { DEG, delta } from '../src/geo.js';
import { DAY, HOUR, localTime, midnight } from '../src/dates.js';
import { seaLevels } from '../src/levels.js';
import { checkHourly } from '../src/validate.js';
import { compareDays, dayValues, sampleDescription } from '../src/ui/comparison.js';
import { offshoreTrain } from '../src/scene/ocean.js';

const near = (a, b, tol = 1e-8) => assert.ok(Math.abs(a - b) < tol, a + ' ≠ ' + b);
const spot = { normal: 0, bottom: 'reef', exposure: 1, width: 120, x: 0, z: 0 };
const totals = { height: 1.5, period: 10, waveFrom: 0, wind: 0 };
const sea = { wave_height: 1.5, wave_period: 10, wave_direction: 0 };
const ray = (from, height = 1, period = 10) => ({ from, height, period, ...waveEnergy(height, period) });
const primary = { swell_wave_height: 1, swell_wave_period: 12, swell_wave_direction: 355 };
const secondary = {
  secondary_swell_wave_height: 0.6,
  secondary_swell_wave_period: 9,
  secondary_swell_wave_direction: 50,
};
const day = '2026-03-01';
const hour = midnight(day) + HOUR / 2;
function series(values, time = hour) {
  const size = Object.values(values)[0].length;
  return {
    utc_offset_seconds: 0,
    hourly: {
      time: Array.from({ length: size }, (_, i) => new Date(time + i * HOUR).toISOString().slice(0, 16)),
      ...values,
    },
  };
}

test('irregular deep-water waves use significant height, one wavelength and group speed', () => {
  const { density, energy, power } = waveEnergy(2, 10);
  near(density, 2.5138125);
  near(energy, (density * 9.81 * 100) / (2 * Math.PI));
  near(power, energy / 20);
  near(waveEnergy(4, 10).power, 4 * power);
  near(waveEnergy(2, 20).power, 2 * power);
  near(waveEnergy(2, 20).energy, 4 * energy);
  assert.deepEqual(waveEnergy(0, null), { density: 0, energy: 0, power: 0 });
  for (const [h, t] of [
    [null, 8],
    [-1, 8],
    [1, null],
    [NaN, 10],
    [2, 0],
  ]) {
    assert.equal(waveEnergy(h, t).energy, null);
  }
});

test('different forecasts of a single swell cannot create a second system', () => {
  const a = { name: 'A', sea: { ...sea, ...primary } };
  const b = { name: 'B', sea: { ...sea, ...primary, swell_wave_direction: 60 } };
  const ensemble = combineModels([a, b]);
  assert.equal(ensemble.systemSource, 'A');
  assert.equal(ensemble.systems.length, 1);
  assert.equal(ensemble.systems[0].from, 355);
  near(ensemble.swellFrom, 27.5);
  near(ensemble.height, 1.5);
  assert.equal(breakAt(spot, ensemble).crossing, null);
  const c = { name: 'C', sea: { ...b.sea, ...secondary } };
  const d = { name: 'D', sea: { ...c.sea, wave_height: null } };
  const rich = waveSystems([a, b, d, c]);
  assert.equal(rich.systemSource, 'C');
  assert.deepEqual(
    rich.systems.map(s => s.from),
    [60, 50]
  );
  const missing = { ...secondary, secondary_swell_wave_period: null };
  assert.equal(waveSystems([{ name: 'A', sea: { ...sea, ...primary, ...missing } }]).systems.length, 1);
});

test('hourly interpolation follows a swell when second and third ranks swap across north', () => {
  const data = series({
    swell_wave_height: [1, 1.1],
    swell_wave_period: [14, 14],
    swell_wave_direction: [20, 24],
    secondary_swell_wave_height: [0.6, 0.5],
    secondary_swell_wave_period: [10, 7],
    secondary_swell_wave_direction: [355, 80],
    tertiary_swell_wave_height: [0.4, 0.3],
    tertiary_swell_wave_period: [7, 11],
    tertiary_swell_wave_direction: [70, 5],
    wind_wave_height: [0, 0.2],
    wind_wave_direction: [0, 140],
    wind_wave_period: [0, 2],
  });
  const original = structuredClone(data);
  const middle = sample(data, hour + HOUR / 2);
  near(middle.secondary_swell_wave_height, 0.45);
  near(middle.secondary_swell_wave_direction, 0);
  near(middle.secondary_swell_wave_period, 10.5);
  near(middle.tertiary_swell_wave_direction, 75);
  near(middle.wind_wave_height, 0.1);
  near(middle.wind_wave_direction, 140);
  near(middle.wind_wave_period, 2);
  near(sample(data, hour + HOUR / 2, false).secondary_swell_wave_direction, 80);
  assert.deepEqual(data, original);
  data.hourly.secondary_swell_wave_direction[1] = null;
  assert.equal(sample(data, hour + HOUR / 2).secondary_swell_wave_direction, null);
});

test('the secondary swell and tertiary swell must have metric units and physical ranges', () => {
  const data = series({
    secondary_swell_wave_height: [0.9, null],
    tertiary_swell_wave_period: [12, 0],
    tertiary_swell_wave_direction: [360, 10],
  });
  data.hourly_units = {
    time: 'iso8601',
    secondary_swell_wave_height: 'm',
    tertiary_swell_wave_period: 's',
    tertiary_swell_wave_direction: '°',
  };
  const check = () =>
    checkHourly('waves', data, { start: hour, end: hour + HOUR }, [], Object.keys(data.hourly).slice(1));
  assert.doesNotThrow(check);
  data.hourly.tertiary_swell_wave_direction[0] = 361;
  assert.throws(check, /range/);
  data.hourly.tertiary_swell_wave_direction[0] = 0;
  data.hourly_units.secondary_swell_wave_height = 'ft';
  assert.throws(check, /expected m/);
});

test('the two leading systems at the break define the smaller angle, with weak and landward rays excluded', () => {
  const { rays } = incidentSystems([ray(40, 0.25), ray(355), ray(5, 0.92), ray(170, 2)], 0);
  assert.deepEqual(
    rays.map(r => r.from),
    [355, 5, 40, 170]
  );
  near(rays.at(-1).share, 0);
  near(
    rays.reduce((sum, r) => sum + r.share, 0),
    1
  );
  near(crossingOf(rays).angle, 10);
  assert.equal(crossingOf(rays).nearAngle, null);
  assert.equal(crossingOf(incidentSystems([ray(0), ray(180)], 0).rays), null);
  assert.equal(crossingOf(incidentSystems([ray(0), ray(20, 0.05)], 0).rays), null);
  assert.equal(crossingOf(incidentSystems([ray(0), ray(0)], 0).rays).angle, 0);
  near(crossingOf(incidentSystems([ray(280), ray(80)], 0).rays).angle, 160);
});

test('splitting a sea into collinear systems does not add their heights to the total', () => {
  const single = breakAt(spot, totals);
  const split = breakAt(spot, { ...totals, systems: [ray(0, 0.9), ray(0, 1.2)] });
  for (const key of ['height', 'depth', 'energy', 'power', 'from', 'length']) near(split[key], single[key]);
  near(split.systems[0].share, 0.64);
  near(split.crossing.angle, 0);
  near(single.energy, waveEnergy(1.5, 10).energy);
  const oblique = breakAt(spot, { ...totals, systems: [ray(60), ray(300)] });
  near(oblique.power, single.power / 2);
  near(oblique.energy, single.energy / 2);
  near(oblique.crossing.angle, 120);
  near(delta(0, oblique.from), 0);
  assert.ok(oblique.height < single.height);
  const blocked = breakAt(spot, { ...totals, systems: [ray(95), ray(210)] });
  assert.equal(blocked.height, 0);
  assert.equal(blocked.energy, 0);
  assert.equal(blocked.arrivalFrom, null);
  assert.equal(blocked.crossing, null);
});

test('separate refracted rays conserve the total normal flux at the common breaking depth', () => {
  const systems = [ray(325, 1.7, 16), ray(38, 1.25, 9), { ...ray(2, 0.44, 4), wind: true }];
  const b = breakAt(spot, { ...totals, systems });
  near(b.height / b.depth, 0.78, 0.001);
  near(b.crossing.angle, 73);
  assert.ok(b.crossing.nearAngle > 0 && b.crossing.nearAngle < b.crossing.angle);
  let sum = 0;
  for (const r of b.systems) {
    const { phaseSpeed, groupSpeed } = dispersion(r.period, b.depth);
    const nearAngle = delta(spot.normal, r.nearFrom) * DEG;
    near(Math.sin(nearAngle) / phaseSpeed, Math.sin(r.incidence) / ((9.81 * r.period) / (2 * Math.PI)));
    sum += (b.power * r.share) / (groupSpeed * Math.cos(nearAngle));
    near(waveEnergy(r.nearHeight, r.period).density * groupSpeed * Math.cos(nearAngle), b.power * r.share);
  }
  near(Math.hypot(...b.systems.map(r => r.nearHeight)), b.height);
  near(sum, (1025 * 9.81 * b.height ** 2) / 16000);
  assert.ok(systems.every(system => !('nearFrom' in system)));
});

test('offshore crests retain both source bearings, periods and variances in the rotated scene', () => {
  const first = ray(191, 0.9, 11),
    second = ray(147, 0.5, 9);
  const [x, z, frequency, a] = offshoreTrain(first);
  const [u, v, secondFrequency, b] = offshoreTrain(second);
  near(1 / Math.hypot(x, z), (9.81 * first.period ** 2) / (2 * Math.PI));
  near(Math.acos((x * u + z * v) / (Math.hypot(x, z) * Math.hypot(u, v))) / DEG, 44);
  near(frequency * first.period, 1);
  near(secondFrequency * second.period, 1);
  near((a ** 2 + b ** 2) / 2, (first.height ** 2 + second.height ** 2) / 16);
});

test('only a measured wind-wave partition, not an air bearing, can be a crossing system', () => {
  const first = {
    name: 'A',
    sea: { ...sea, ...primary },
    air: { wind_speed_10m: 8, wind_direction_10m: 60 },
  };
  assert.equal(breakAt(spot, combineModels([first])).crossing, null);
  Object.assign(first.sea, { wind_wave_height: 0.7, wind_wave_period: 5, wind_wave_direction: 35 });
  const actual = breakAt(spot, combineModels([first]));
  assert.equal(actual.systems[1].wind, true);
  near(actual.crossing.angle, 40);
  const windOnly = breakAt(spot, { wind: 8, windFrom: 20 });
  assert.ok(windOnly.windOnly && windOnly.height > 0);
  for (const key of ['arrivalFrom', 'energy', 'power', 'crossing']) assert.equal(windOnly[key], null);
  assert.equal(breakAt(spot, totals).crossing, null);
  assert.equal(breakAt(spot, { ...totals, height: 0 }).energy, 0);
  assert.equal(breakAt(spot, { ...totals, waveFrom: null }).energy, null);
});

test('wind class is relative to the beach and remains unknown for incomplete records', () => {
  const label = (windFrom, wind = 6) => breakAt(spot, { ...totals, windFrom, wind }).windType;
  assert.equal(label(0), 'К берегу');
  assert.equal(label(58), 'Боковой к берегу');
  assert.equal(label(85), 'Боковой');
  assert.equal(label(120), 'Боковой от берега');
  assert.equal(label(160), 'От берега');
  assert.equal(label(0, 0.5), 'Штиль');
  assert.equal(label(null), 'Без направления');
  assert.equal(label(0, null), 'Нет данных');
});

test('ocean currents travel toward the supplied bearing and are converted from km/h', () => {
  const ocean = series({
    sea_level_height_msl: [0.6, 0.4, 0.2],
    ocean_current_velocity: [3.6, 1.8, 0],
    ocean_current_direction: [350, 10, 0],
  });
  const forecast = makeForecast({ models: [] }, { ocean });
  const s = forecast.at(hour + HOUR / 2);
  near(s.currentSpeed, 0.75);
  near(s.currentToward, 0);
  near(s.levelChange, -0.2);
  near(s.level, 0.5);
  near(s.tide, 0.1);
  assert.equal(forecast.at(hour).levelChange, null);
  assert.equal(forecast.at(hour + 2 * HOUR).currentToward, null);
  assert.equal(forecast.at(hour - 1).currentSpeed, null);
});

test('extrema use neighbours across local midnight, combine plateaux and never bridge gaps', () => {
  const ocean = series(
    { sea_level_height_msl: [0.8, 0.2, 0.2, 0.7, 0.4, null, 0.1, 0.6, 0.6, 0.5] },
    hour - 2 * HOUR
  );
  const levels = seaLevels(ocean);
  assert.deepEqual(levels(hour - DAY).turns, []);
  assert.deepEqual(
    levels(hour).turns.map(t => [localTime(t.at), t.high, t.level]),
    [
      ['00:00', false, 0.2],
      ['01:30', true, 0.7],
      ['06:00', true, 0.6],
    ]
  );
  assert.equal(levels(hour).points.filter(p => p.level === null).length, 1);
  assert.deepEqual(seaLevels(null)(hour), { points: [], turns: [] });
});

test('day rail uses the selected local minute, spot and same calculations as details', () => {
  const s = { ...totals, systems: [ray(300), ray(40, 0.8)] };
  const time = midnight(day) + 6 * HOUR + 17 * 60000;
  const forecast = { at: () => s };
  const days = compareDays(day, time, spot, forecast);
  assert.equal(days.length, 11);
  assert.equal(days[0].at, time - 5 * DAY);
  assert.equal(days[10].at, time + 5 * DAY);
  assert.ok(days.every(v => localTime(v.at) === '06:17'));
  const detail = breakAt(spot, s);
  const v = days[5];
  near(v.height, detail.height);
  near(v.energy, detail.energy);
  near(v.from, detail.arrivalFrom);
  near(v.crossing.angle, detail.crossing.angle);
  assert.match(sampleDescription(v), /100°/);
  assert.match(dayValues(v, v.energy), /--energy:100/);
  const other = compareDays(day, time, { ...spot, normal: 320 }, forecast);
  assert.notEqual(other[5].energy, v.energy);
  const empty = compareDays(day, time, spot, { at: () => ({}) })[0];
  assert.equal(empty.height, null);
  assert.equal(empty.energy, null);
  assert.doesNotMatch(dayValues(empty, 0) + sampleDescription(empty), /NaN|undefined|Infinity/);
});

test('hour and day warnings carry model signals and preserve the last valid time in accelerated playback', () => {
  const forecast = { at: () => ({ ...totals, stormModels: 1, storms: ['TC'], gust: 22 }) };
  const days = compareDays(day, midnight(day) + 24 * HOUR - 300000, spot, forecast);
  const label = sampleDescription(days[0]);
  assert.match(label, /гроза/);
  assert.match(label, /Циклон/);
  assert.match(label, /порывы/);
  assert.equal(localTime(days[0].at), '23:55');
  assert.equal(localTime(days.at(-1).at), '23:30');
});
