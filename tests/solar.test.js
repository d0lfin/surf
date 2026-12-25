import test from 'node:test';
import assert from 'node:assert/strict';
import { localDay, midnight, localTime, windowFor, HOUR, DAY, shiftDay } from '../src/dates.js';
import { solarPosition, sunTimes } from '../src/sun.js';
import { defaultTime } from '../src/ui/timeline.js';

test('five days of history, today and five days ahead in UTC+05:30', () => {
  for (const day of ['2026-01-01', '2026-12-29', '2028-02-29']) {
    const { start, end } = windowFor(day);
    assert.equal(localDay(start), shiftDay(day, -5));
    assert.equal(localDay(end), shiftDay(day, 5));
    assert.equal(localTime(start), '00:00');
    assert.equal(localTime(end), '23:30');
    assert.equal((end - start) / (HOUR / 2) + 1, 528);
    assert.equal(new Date(midnight(day)).toISOString().slice(11, 16), '18:30');
    assert.equal(shiftDay(localDay(start), 5), day);
    assert.equal(localDay(midnight(day) - 1), shiftDay(day, -1));
  }
});

test('Ahangama sunrise, sunset and solar elevation are consistent for different seasons', () => {
  const dec = sunTimes(midnight('2026-12-25'));
  assert.equal(localTime(dec.sunrise), '06:15');
  assert.equal(localTime(dec.sunset), '18:02');
  const june = sunTimes(midnight('2026-06-21'));
  assert.ok(june.sunset - june.sunrise > dec.sunset - dec.sunrise);
  for (let n = 0; n < 365; n += 9) {
    const t = midnight('2026-01-01') + n * DAY;
    const { sunrise, sunset } = sunTimes(t);
    const a = solarPosition(sunrise),
      b = solarPosition(sunset);
    assert.ok(a.azimuth > 62 && a.azimuth < 120 && b.azimuth > 240 && b.azimuth < 300);
    assert.ok(Math.abs(a.altitude + 0.833) < 0.14 && Math.abs(b.altitude + 0.833) < 0.14);
    assert.ok(solarPosition(t + 12 * HOUR).altitude > 58);
    assert.equal(solarPosition(t).daylight, 0);
  }
});

test('the initial daylight view never relabels a stale forecast as current', () => {
  const day = '2026-12-25',
    t = midnight(day);
  assert.equal(defaultTime(day, t + 12 * HOUR), t + 12 * HOUR);
  assert.equal(defaultTime(day, t + 22 * HOUR), t + 10 * HOUR);
  assert.equal(localDay(defaultTime(day, t + 12 * DAY)), day);
});
