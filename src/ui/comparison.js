import { DAY, localDay, localTime, midnight, shortDate, windowFor } from '../dates.js';
import { breakAt, RIDER_HEIGHT } from '../break.js';
import { html, units } from './format.js';

// Compare the same clock time at this one break, including the exact minute
// of a selected sunrise. The whole chart has one zero-based, metric scale.
export function compareDays(day, time, spot, forecast) {
  const offset = time - midnight(localDay(time));
  const { start } = windowFor(day);
  return Array.from({ length: 11 }, (_, i) => {
    const at = start + i * DAY + offset;
    return { at, height: breakAt(spot, forecast.at(at)).height };
  });
}

// Upright figure with head at y=0 and feet at y=100.
const person =
  '<svg viewBox="0 0 34 100" aria-hidden="true" fill="currentColor">' +
  '<circle cx="17" cy="6" r="6"/><path d="M12 12h10l1 3 6 2c2 2 3 6 3 10l2 20-3 2-2-3-4-20-1 16 2 9-2 22-1 22 3 3-1 2h-7l-1-45-2 1-3 44H5l-1-2 3-3-1-22-1-22 3-9-1-16-3 20-2 3-2-2 2-20c0-4 1-8 3-10l6-2z"/></svg>';

export function comparison(day, time, spot, forecast) {
  const values = compareDays(day, time, spot, forecast);
  const ceiling = Math.max(RIDER_HEIGHT, ...values.map(v => v.height)) * 1.12;
  const pct = h => ((100 * h) / ceiling).toFixed(3) + '%';
  const readout = height => units(height, 'м', 2);
  const selected = values.find(v => v.at === time);
  const title = 'Прибой в ' + localTime(time);
  let bars = '';
  for (const sample of values) {
    const value = readout(sample.height),
      date = shortDate(sample.at);
    const description = date + ' · ' + localTime(time) + ' · ' + value;
    bars +=
      '<button type="button" class="wave-day" data-stamp="' +
      sample.at +
      '" data-value="' +
      html(date + ' · ' + value) +
      '" aria-label="' +
      html(description) +
      '" aria-pressed="' +
      (sample === selected) +
      '" title="' +
      html(description) +
      '">' +
      '<i style="height:' +
      pct(sample.height) +
      '"></i><span>' +
      date.split(' ')[0] +
      '</span></button>';
  }
  return (
    '<section class="comparison" aria-label="Сравнить прибой в одно время на все 11 дней">' +
    '<h3>' +
    title +
    '<small id="bar-value">' +
    shortDate(time) +
    ' · ' +
    readout(selected.height) +
    '</small></h3>' +
    '<div class="bars" style="--person:' +
    pct(RIDER_HEIGHT) +
    '">' +
    bars +
    '<div class="scale-ref" aria-hidden="true">' +
    person +
    '<span>1,75 м</span></div></div>' +
    '<p class="meta">Выберите день. Для масштаба справа показан сёрфер ростом 1,75 м.</p></section>'
  );
}

export function bindComparison(body, setTime) {
  const readout = body.querySelector('#bar-value');
  const current = readout.textContent;
  for (const b of body.querySelectorAll('.wave-day')) {
    b.onclick = () => {
      const focus = b.matches(':focus-visible');
      setTime(Number(b.dataset.stamp));
      if (focus) body.querySelector('.wave-day[aria-pressed=true]')?.focus({ preventScroll: true });
    };
    b.onpointerenter = b.onfocus = () => {
      readout.textContent = b.dataset.value;
    };
    b.onpointerleave = b.onblur = () => {
      readout.textContent = current;
    };
  }
}
