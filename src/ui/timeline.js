import { DAY, HOUR, localDay, localTime, midnight, shiftDay, shortDate, windowFor } from '../dates.js';
import { clamp } from '../geo.js';
import { sunTimes } from '../sun.js';
import { $, switchIcon, weatherSymbol } from './format.js';

const step = HOUR / 2;
export const floorSlot = ms => Math.round(ms / step) * step;
export function defaultTime(day, now = Date.now()) {
  const time = floorSlot(now);
  const { sunrise, sunset } = sunTimes(time);
  if (localDay(time) === day && time > sunrise + HOUR && time < sunset - HOUR) return time;
  // A dated daylight view keeps the shoreline legible when it is night in
  // Sri Lanka. Only the real current half hour may light the "Сейчас" button.
  return midnight(day) + 10 * HOUR;
}

export function timeline(index, onTime) {
  const { start, end } = windowFor(index.day);
  const days = $('day-track'),
    hour = $('hour');
  const today = localDay(Date.now());
  const fmt = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };
  const ticks = document.querySelector('.ticks');
  ticks.innerHTML = '<i></i>'.repeat(25);
  let current = midnight(index.day),
    events = sunTimes(current);
  let drag = false;
  function selectTime(t, action) {
    onTime(clamp(t, start, end), action);
  }
  function changeDay(day) {
    selectTime(start + day * DAY + ((current - start) % DAY));
  }
  for (let n = 0; n < 11; n++) {
    const date = start + n * DAY;
    const btn = document.createElement('button');
    const actual = localDay(date) === today;
    btn.className = 'day' + (actual ? ' today' : '');
    const title = shortDate(date, fmt);
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.innerHTML =
      '<span>' +
      shortDate(date, { weekday: 'short' }) +
      '</span><span>' +
      shortDate(date, { day: 'numeric' }) +
      '</span>';
    btn.addEventListener('click', () => changeDay(n));
    btn.addEventListener('keydown', e => {
      const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (delta) {
        const pos = clamp(n + delta, 0, 10);
        days.children[pos].focus();
        changeDay(pos);
        e.preventDefault();
      }
    });
    days.appendChild(btn);
  }
  days.addEventListener('pointerdown', e => {
    if (e.button) return;
    drag = { id: e.pointerId, x: e.clientX };
  });
  days.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId || (Math.abs(e.clientX - drag.x) < 7 && !drag.moved)) return;
    drag.moved = true;
    days.setPointerCapture(e.pointerId);
    const bounds = days.getBoundingClientRect();
    const n = clamp(Math.floor(((e.clientX - bounds.left) / bounds.width) * 11), 0, 10);
    if (Math.floor((current - start) / DAY) !== n) changeDay(n);
  });
  for (const type of ['pointerup', 'pointercancel'])
    window.addEventListener(type, () => {
      drag = false;
    });
  $('next').onclick = () => selectTime(current + DAY);
  $('prev').onclick = () => selectTime(current - DAY);
  hour.addEventListener('input', () => {
    selectTime(midnight(localDay(current)) + step * Number(hour.value));
  });
  $('now').onclick = () => selectTime(floorSlot(Date.now()));
  for (const [id, key] of [
    ['rise', 'sunrise'],
    ['set', 'sunset'],
  ]) {
    $(id).onclick = () => selectTime(events[key], id);
  }
  function update(snapshot) {
    const { time, weather, solar, light } = snapshot;
    current = time;
    events = solar;
    const day = localDay(time),
      base = midnight(day);
    for (const [n, button] of Array.from(days.children).entries()) {
      button.setAttribute('aria-pressed', String(day === shiftDay(index.day, n - 5)));
    }
    $('prev').disabled = time < start + DAY;
    $('next').disabled = time > end - DAY;
    switchIcon(
      $('weather-icon'),
      $('cycle').checked ? 'clock-3' : weatherSymbol(weather.weather, light.visible)
    );
    $('time').textContent = localTime(time);
    $('date-label').textContent = shortDate(time);
    $('clock').title = shortDate(time, fmt) + ' · Шри-Ланка, UTC+05:30';
    const near = floorSlot(Date.now());
    $('now').classList.toggle('current', near === time);
    $('now').disabled = near < start || near > end;
    const messages = [];
    if (localDay(Date.now()) !== index.day)
      messages.push(
        'Снимок от ' + shortDate(midnight(index.day), { day: 'numeric', month: 'long', year: 'numeric' })
      );
    if (!weather.waveCount) messages.push('Только ветровая волна');
    else if (!weather.windCount) messages.push('Нет данных ветра');
    else if (index.unavailable.length) messages.push('Неполные данные');
    $('stale').hidden = messages.length === 0;
    $('stale').textContent = messages.join(' · ');
    // The full rail represents 24 hours. The last selectable half hour is
    // 23:30, and solar events may fall between two selectable positions.
    const slot = clamp(Math.round((time - base) / step), 0, 47);
    hour.value = slot;
    hour.setAttribute('aria-valuetext', localTime(time) + ' · Шри-Ланка');
    const pct = t => ((t - base) / DAY) * 100 + '%';
    hour.style.setProperty('--offset', pct(time - slot * step));
    $('hour-track').style.setProperty('--start', pct(solar.sunrise));
    $('hour-track').style.setProperty('--end', pct(solar.sunset));
    for (const [id, ms, name] of [
      ['rise', solar.sunrise, 'Восход'],
      ['set', solar.sunset, 'Закат'],
    ]) {
      $(id).querySelector('span').textContent = localTime(ms);
      $(id).setAttribute('aria-label', name + ' в ' + localTime(ms));
    }
  }
  return { update, selectTime };
}
