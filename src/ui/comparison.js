import { DAY, localDay, localTime, midnight, shortDate, windowFor } from '../dates.js';
import { breakAt, RIDER_HEIGHT } from '../break.js';
import { highWind } from '../forecast.js';
import { bearing, crossLabel, degrees, html, levelTrend, num, travelArrow, units } from './format.js';

export function surfSample(at, spot, forecast) {
  const weather = forecast.at(at);
  const wave = breakAt(spot, weather);
  return {
    at,
    height: wave.hasHeight ? wave.height : null,
    period: wave.period,
    energy: wave.energy,
    from: wave.arrivalFrom,
    crossing: wave.crossing,
    wind: weather.wind,
    windFrom: weather.windFrom,
    windType: wave.windType,
    windSide: wave.windSide,
    level: weather.level,
    levelChange: weather.levelChange,
    windOnly: wave.windOnly,
    warning: [
      weather.stormModels > 0 && 'Возможна гроза',
      highWind(weather) && 'Сильный ветер или порывы',
      weather.storms?.length && 'Циклон в регионе',
    ]
      .filter(Boolean)
      .join(' · '),
  };
}

export function sampleDescription(s) {
  const x = s.crossing;
  const trend = levelTrend(s.levelChange);
  return [
    localTime(s.at),
    (s.windOnly ? 'Оценка по ветру ' : 'Прибой ') + units(s.height, 'м', 2),
    'Период ' + units(s.period || null, 'с'),
    'Энергия ' + units(s.energy, 'кДж/м', 0),
    'Волны от ' + bearing(s.from),
    x
      ? 'Пересечение ' +
        degrees(x.angle) +
        ' (' +
        crossLabel(x) +
        '). Вторая от ' +
        bearing(x.secondaryFrom) +
        ', доля ' +
        num(x.share * 100, 0) +
        '%'
      : 'Угол пересечения не определён',
    'Ветер ' + units(s.wind, 'м/с') + (s.windSide ? ' от ' + bearing(s.windFrom) : '') + ' · ' + s.windType,
    'Уровень моря ' + units(s.level, 'м', 2) + (trend ? ', ' + trend : ''),
    s.warning,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function directionCell(s) {
  return '<span class="arrival">' + travelArrow(s.from) + degrees(s.from) + '</span>';
}

export function crossingCell(s) {
  const x = s.crossing;
  if (!x) return '<span class="cross-angle">—</span>';
  const strong = x.angle >= 45 && x.share >= 0.1;
  // Two wave axes in the same north-up frame as the compass.
  const axes =
    '<svg aria-hidden="true" viewBox="-8 -8 16 16" stroke-width="2.1" stroke-linecap="round">' +
    '<path transform="rotate(' +
    s.from +
    ')" stroke="#88e6d3" d="M0 -7V7"/>' +
    '<path transform="rotate(' +
    x.secondaryFrom +
    ')" stroke="#ffc098" opacity="' +
    (x.share < 0.1 ? 0.5 : 1) +
    '" d="M0 -7V7"/></svg>';
  return '<span class="cross-angle' + (strong ? ' wide' : '') + '">' + axes + degrees(x.angle) + '</span>';
}

export function windCell(s) {
  const arrow = s.windSide ? travelArrow(s.windFrom) : '';
  return '<span class="air-speed ' + (s.windSide || '') + '">' + arrow + num(s.wind) + '</span>';
}

export function dayValues(s, maxEnergy) {
  const pct = maxEnergy && s.energy ? ((s.energy / maxEnergy) * 100).toFixed(2) : 0;
  const trend = levelTrend(s.levelChange);
  const symbol = !trend ? '' : trend === 'без изменений' ? '→' : s.levelChange > 0 ? '↑' : '↓';
  return (
    '<span>' +
    num(s.height) +
    '</span><span>' +
    num(s.period || null) +
    '</span>' +
    '<span class="energy" style="--energy:' +
    pct +
    '%">' +
    num(s.energy, 0) +
    '</span>' +
    directionCell(s) +
    crossingCell(s) +
    windCell(s) +
    '<span class="level">' +
    symbol +
    num(s.level, 2) +
    '</span>'
  );
}

// Compare the same clock time at this one break, including the exact minute
// of a selected sunrise. The whole chart has one zero-based, metric scale.
export function compareDays(day, time, spot, forecast) {
  const offset = time - midnight(localDay(time));
  const { start, end } = windowFor(day);
  return Array.from({ length: 11 }, (_, i) => {
    const at = Math.min(end, start + i * DAY + offset);
    return surfSample(at, spot, forecast);
  });
}

// Upright figure with head at y=0 and feet at y=100.
const person =
  '<svg viewBox="0 0 34 100" aria-hidden="true" fill="currentColor">' +
  '<circle cx="17" cy="6" r="6"/><path d="M12 12h10l1 3 6 2c2 2 3 6 3 10l2 20-3 2-2-3-4-20-1 16 2 9-2 22-1 22 3 3-1 2h-7l-1-45-2 1-3 44H5l-1-2 3-3-1-22-1-22 3-9-1-16-3 20-2 3-2-2 2-20c0-4 1-8 3-10l6-2z"/></svg>';

export function comparison(values, time) {
  const ceiling = Math.max(RIDER_HEIGHT, ...values.map(v => v.height)) * 1.12;
  const pct = h => ((100 * h) / ceiling).toFixed(3) + '%';
  const readout = height => units(height, 'м', 2);
  const selected = values.find(v => v.at === time);
  const title = 'Прибой в ' + localTime(time);
  let bars = '';
  for (const sample of values) {
    const value = readout(sample.height),
      date = shortDate(sample.at);
    const description = date + ' · ' + localTime(sample.at) + ' · ' + value;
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
