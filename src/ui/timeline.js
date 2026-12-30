import { DAY, HOUR, localDay, localTime, midnight, shortDate, windowFor } from '../dates.js';
import { clamp } from '../geo.js';
import { sunTimes } from '../sun.js';
import { $, switchIcon, weatherSymbol } from './format.js';
import { dayValues, sampleDescription } from './comparison.js';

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

export function timeline(index, onTime, redraw) {
  const { start, end } = windowFor(index.day);
  const days = $('day-track'),
    hour = $('hour');
  const rail = $('timeline'),
    toggle = $('forecast-toggle');
  const short = matchMedia('(max-height:620px)');
  let selected = -1,
    rendered;
  function reveal(reset = false) {
    const active = days.children[selected];
    if (!active || !days.clientWidth) return;
    const offset = active.getBoundingClientRect().left - days.getBoundingClientRect().left;
    if (reset || offset < -1 || offset + active.offsetWidth > days.clientWidth + 1) {
      // Start with the selected day and the forecast ahead of it. Show
      // earlier dates too when there is room, even after opening the panel.
      days.scrollLeft += offset;
    }
  }
  function layout() {
    if (!days.clientWidth) return;
    const style = getComputedStyle(days);
    const min = parseFloat(style.getPropertyValue('--col'));
    const gap = parseFloat(style.columnGap);
    const count = clamp(Math.floor((days.clientWidth + gap) / (min + gap)), 1, 11);
    days.style.setProperty('--visible', count);
    // Let the browser pan only when there are dates outside the frame.
    // With all dates visible, horizontal gestures scrub between days.
    days.classList.toggle('scrollable', days.scrollWidth > days.clientWidth);
    document.documentElement.style.setProperty('--rail-bottom', rail.getBoundingClientRect().bottom + 'px');
    reveal(true);
    redraw();
  }
  function expand(show) {
    rail.classList.toggle('collapsed', !show);
    toggle.setAttribute('aria-expanded', String(show));
    toggle.title = show ? 'Свернуть прогноз по дням' : 'Показать волны и ветер по дням';
    layout();
  }
  toggle.onclick = () => expand(rail.classList.contains('collapsed'));
  short.addEventListener('change', () => expand(!short.matches));
  expand(!short.matches);
  const resize = new ResizeObserver(layout);
  resize.observe(rail);
  window.addEventListener('resize', layout);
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
    if (actual) btn.setAttribute('aria-current', 'date');
    btn.dataset.date = actual ? 'Сегодня · ' + title : title;
    btn.innerHTML =
      '<span class="weekday">' +
      shortDate(date, { weekday: 'short' }) +
      '</span><span class="monthday">' +
      shortDate(date, { day: 'numeric' }) +
      '</span><span class="day-values" aria-hidden="true"></span>';
    btn.addEventListener('click', () => changeDay(n));
    btn.addEventListener('keydown', e => {
      const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (delta) {
        const pos = clamp(n + delta, 0, 10);
        days.children[pos].focus({ preventScroll: true });
        changeDay(pos);
        e.preventDefault();
      }
    });
    days.appendChild(btn);
  }
  days.addEventListener('pointerdown', e => {
    if (e.button || (e.pointerType === 'touch' && days.classList.contains('scrollable'))) return;
    drag = {
      id: e.pointerId,
      x: e.clientX,
      start: days.scrollLeft,
      scroll: days.classList.contains('scrollable'),
    };
  });
  days.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId || (Math.abs(e.clientX - drag.x) < 7 && !drag.moved)) return;
    drag.moved = true;
    days.setPointerCapture(e.pointerId);
    if (drag.scroll) {
      days.classList.add('panning');
      days.scrollLeft = drag.start + drag.x - e.clientX;
      return;
    }
    const bounds = days.getBoundingClientRect();
    const x = e.clientX - bounds.left + days.scrollLeft;
    const n = clamp(Math.floor((x / days.scrollWidth) * 11), 0, 10);
    if (Math.floor((current - start) / DAY) !== n) changeDay(n);
  });
  for (const type of ['pointerup', 'pointercancel'])
    window.addEventListener(type, e => {
      if (drag.id !== e.pointerId) return;
      days.classList.remove('panning');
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
    if (rendered !== snapshot.days) {
      $('forecast-spot').textContent = snapshot.spot.name;
      const maxEnergy = Math.max(0, ...snapshot.days.map(s => s.energy ?? 0));
      snapshot.days.forEach((s, n) => {
        const button = days.children[n];
        button.classList.toggle('has-warning', !!s.warning);
        button.title = button.dataset.date + ' · ' + sampleDescription(s);
        button.setAttribute('aria-label', button.title);
        button.lastElementChild.innerHTML = dayValues(s, maxEnergy);
      });
      rendered = snapshot.days;
    }
    const position = Math.floor((time - start) / DAY);
    if (position !== selected) {
      const initial = selected < 0;
      selected = position;
      for (const button of days.children)
        button.setAttribute('aria-pressed', String(button === days.children[selected]));
      reveal(initial);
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
    if (!snapshot.wave.hasHeight) messages.push('Нет оценки прибоя');
    else if (!weather.waveCount) messages.push('Только ветровая волна');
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
  return { update, selectTime, expand };
}
