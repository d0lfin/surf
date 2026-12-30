import { DAY, HOUR, localDay, localTime, midnight, shortDate } from '../dates.js';
import {
  bearing,
  crossLabel,
  degrees,
  directionIcon,
  html,
  icon,
  levelTrend,
  num,
  travelArrow,
  units,
} from './format.js';
import { crossingCell, directionCell, sampleDescription, surfSample, windCell } from './comparison.js';

export const row = (name, value) =>
  '<div class="row"><span>' + name + '</span><span>' + value + '</span></div>';

const finite = Number.isFinite;
const colors = ['#7fe4cf', '#ffbc8f', '#9cbcff', '#e4b7f5'];
const percent = share => (share > 0 && share < 0.01 ? '&lt;1%' : num(share * 100, 0) + '%');

// Bearings are clockwise from north. Draw from the seaward end in to the
// centre, with a matching row below for every system (also without colour).
function compassDiagram(spot, wave, near) {
  const sources = wave.systems.length ? wave.systems : [{ from: wave.arrivalFrom, share: 1 }];
  const ticks = Array.from(
    { length: 24 },
    (_, i) => '<path transform="rotate(' + i * 15 + ')" d="M0 -46v' + (i % 3 ? 3 : 6) + '"/>'
  ).join('');
  const arrows = sources
    .map((ray, i) => {
      const { share } = ray;
      const from = near ? ray.nearFrom : ray.from;
      if (!finite(from) || !share) return '';
      const scale = 0.58 + 0.42 * Math.sqrt(share);
      return (
        '<g fill="' +
        colors[i] +
        '" transform="rotate(' +
        from +
        ')">' +
        '<path transform="scale(' +
        scale +
        ' 1)" d="M-3 -41H3V-17H7L0 -6 -7 -17H-3Z"/>' +
        '<circle cy="-46" r="2.6"/></g>'
      );
    })
    .reverse()
    .join('');
  return (
    '<svg class="wave-compass" viewBox="-61 -61 122 122" aria-hidden="true">' +
    '<circle r="46" fill="#082631" stroke="#90d5db65"/>' +
    '<g transform="rotate(' +
    spot.normal +
    ')"><path d="M-44 12A46 46 0 0 0 44 12Z" fill="#86b59738"/>' +
    '<path d="M-44 12H44" stroke="#aed5b786"/><path d="M0 11V-44" stroke="#e1fff475" stroke-dasharray="2 3"/></g>' +
    '<g stroke="#bfe7e79e">' +
    ticks +
    '</g><circle r="3" fill="white"/>' +
    arrows +
    '<g fill="currentColor" text-anchor="middle" font-size="10" font-weight="600">' +
    '<text y="-50">С</text><text x="54" y="3">В</text><text y="58">Ю</text><text x="-54" y="3">З</text>' +
    '</g></svg>'
  );
}

export function systems({ wave: b, weather: w, spot }, atBreak = false) {
  const x = b.crossing;
  const canCompare = b.systems.some(r => finite(r.nearFrom));
  const near = canCompare && atBreak;
  const angle = near ? x?.nearAngle : x?.angle;
  const other = near ? 'в море ' + degrees(x?.angle) : 'у пика ≈ ' + degrees(x?.nearAngle);
  const detail = x
    ? crossLabel({ angle, share: x.share }) + ' · ' + other
    : b.systems.length
      ? 'Нет второй заметной волны к споту'
      : 'Нет разбивки по волнам';
  const from = near ? b.systems[0].nearFrom : b.arrivalFrom;
  const summary =
    '<div class="wave-main">' +
    compassDiagram(spot, b, near) +
    '<div class="wave-numbers">' +
    row('Энергия к споту', '<b>' + units(b.energy, 'кДж/м', 0) + '</b>') +
    row('Волны от', bearing(from)) +
    row('Пересечение', degrees(angle)) +
    '<p class="meta">' +
    detail +
    '</p></div></div>';
  if (!b.systems.length) return summary;
  const label = near ? 'У пика' : 'В море';
  const switcher = canCompare
    ? '<div role="group" aria-label="Где сравнить направления волн">' +
      '<button data-zone="sea" aria-pressed="' +
      !near +
      '">В море</button>' +
      '<button data-zone="break" aria-pressed="' +
      near +
      '">У пика</button></div>'
    : '<strong>В море</strong>';
  const source = near ? 'Расчёт у спота' : html(w.systemSource);
  const measure = near ? 'кВт/м' : 'кДж/м';
  let swell = 0;
  const rows = b.systems
    .map((r, i) => {
      const name = r.wind ? 'Ветровая' : 'Свелл ' + ++swell;
      const value = near ? num(r.share * b.power, 2) : num(r.energy, 0);
      return (
        '<tr><th scope="row"><i style="--ray:' +
        colors[i] +
        '"></i>' +
        name +
        '</th><td>' +
        num(near ? r.nearHeight : r.height, 2) +
        '</td><td>' +
        num(r.period) +
        '</td><td>' +
        bearing(near ? r.nearFrom : r.from) +
        '</td><td>' +
        value +
        '</td><td>' +
        percent(r.share) +
        '</td></tr>'
      );
    })
    .join('');
  return (
    summary +
    '<div class="wave-zone">' +
    switcher +
    '<span>' +
    source +
    '</span></div>' +
    '<table class="systems" aria-label="Волны. ' +
    label +
    ' · ' +
    source +
    '">' +
    '<thead><tr><th>Система</th><th>м</th><th>с</th><th>Откуда</th><th>' +
    measure +
    '</th><th>Доля</th></tr></thead>' +
    '<tbody>' +
    rows +
    '</tbody></table>' +
    '<details class="explain"><summary>Как читать направления и доли</summary>' +
    '<p>Север сверху. Стрелки показывают движение, градусы у волн и ветра — откуда они приходят. Затенённая часть круга показывает берег. Угол считаем до округления направлений, поэтому разница чисел в таблице может отличаться на 1°.</p>' +
    '<p>Доля — часть потока энергии к споту. У волн со стороны суши она равна нулю. Сравниваем две системы с наибольшим вкладом. У пика волны поворачивают из-за глубины.</p>' +
    '<p>При доле второй системы меньше 1% угол скрыт. От 10% её вклад считаем заметным и выделяем углы от 45° оранжевым. Эти пороги нужны для сравнения дней.</p>' +
    '<p>Вверху всегда указана энергия к споту на одну расчётную длину волны и метр фронта. Она рассчитана по общей высоте и периоду моделей с поправками для спота.</p>' +
    '<p>В море показаны высота, период, направление и энергия каждой системы из одной модели. У пика видны расчётные высоты, направления и поток в кВт/м. Общая высота складывается из отдельных высот по квадратам.</p></details>'
  );
}

export function windAndSea(s) {
  const { wave: b, weather: w, solar } = s;
  return (
    '<section class="sea-weather"><h3>Ветер и погода</h3>' +
    row(
      b.windType,
      travelArrow(b.windSide ? w.windFrom : null) +
        units(w.wind, 'м/с') +
        (b.windSide ? ' · ' + bearing(w.windFrom) : '')
    ) +
    row('Порывы до', units(w.gust, 'м/с')) +
    row('Вода / воздух', units(w.waterTemp, '°C', 0) + ' / ' + units(w.temperature, '°C', 0)) +
    row(
      'Течение в море',
      directionIcon(w.currentToward) +
        units(w.currentSpeed, 'м/с', 2) +
        (finite(w.currentToward) ? ' к ' + bearing(w.currentToward) : '')
    ) +
    row('Облачность / осадки', units(w.cloud, '%', 0) + ' / ' + units(w.precipitation, 'мм', 1)) +
    row('Восход / закат', solarButtons(solar)) +
    '</section>'
  );
}

export function solarButtons(solar) {
  return ['sunrise', 'sunset']
    .map(key => {
      const name = key === 'sunrise' ? 'восход' : 'закат';
      return (
        '<button class="solar-link" id="panel-' +
        (key === 'sunrise' ? 'rise' : 'set') +
        '" aria-label="Показать ' +
        name +
        ' в ' +
        localTime(solar[key]) +
        '">' +
        icon(key) +
        localTime(solar[key]) +
        '</button>'
      );
    })
    .join(' ');
}

export function levelsChart({ time, weather: w, solar }, forecast) {
  const { points, turns } = forecast.levels(time);
  const levels = points.map(p => p.level).filter(finite);
  if (!levels.length)
    return '<h3>Уровень моря</h3><p class="meta">Нет данных об уровне воды за этот день.</p>';
  const trend = levelTrend(w.levelChange);
  const start = midnight(localDay(time));
  const min = Math.min(...levels),
    range = Math.max(0.1, Math.max(...levels) - min);
  const x = at => (300 * (at - start)) / DAY;
  const y = level => 45 - (38 * (level - min)) / range;
  let path = '',
    next = 'M';
  for (const point of points) {
    if (!finite(point.level)) {
      next = 'M';
      continue;
    }
    path += next + x(point.at) + ' ' + y(point.level);
    next = 'L';
  }
  const clock = x(time);
  return (
    '<section class="levels"><h3>Уровень моря<small>' +
    units(w.level, 'м', 2) +
    (trend ? ' · ' + trend : '') +
    '</small></h3>' +
    '<svg viewBox="0 0 300 52" preserveAspectRatio="none" aria-hidden="true">' +
    '<rect x="' +
    x(solar.sunrise) +
    '" width="' +
    (x(solar.sunset) - x(solar.sunrise)) +
    '" height="52" fill="#ffda8b12"/>' +
    '<path d="M75 0V52M150 0V52M225 0V52" stroke="#a2c6cb38"/>' +
    '<path d="' +
    path +
    '" fill="none" stroke="#7fe4cf" stroke-width="2"/>' +
    turns.map(p => '<circle cx="' + x(p.at) + '" cy="' + y(p.level) + '" r="2.6" fill="#7fe4cf"/>').join('') +
    '<path d="M' +
    clock +
    ' 0V52" stroke="#ffda8b"/>' +
    (finite(w.level) ? '<circle cx="' + clock + '" cy="' + y(w.level) + '" r="4" fill="#ffda8b"/>' : '') +
    '</svg><div class="level-scale" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>' +
    '<div class="turns">' +
    turns
      .map(
        p =>
          '<button data-time="' +
          p.at +
          '" aria-label="' +
          (p.high ? 'Максимум ' : 'Минимум ') +
          localTime(p.at) +
          ' · ' +
          units(p.level, 'м', 2) +
          '">' +
          (p.high ? 'Макс.' : 'Мин.') +
          '<span>' +
          localTime(p.at) +
          '</span>' +
          units(p.level, 'м', 2) +
          '</button>'
      )
      .join('') +
    '</div><p class="meta">Уровень относительно MSL включает приливы и погоду. Время высокой и низкой воды приблизительное.</p></section>'
  );
}

export function hourly(s, forecast) {
  const start = midnight(localDay(s.time));
  const stamps = Array.from({ length: 24 }, (_, h) => start + h * HOUR);
  if (!stamps.includes(s.time)) stamps.push(s.time);
  const rows = stamps
    .sort((a, b) => a - b)
    .map(at => {
      const v = surfSample(at, s.spot, forecast);
      const night = at < s.solar.sunrise || at > s.solar.sunset;
      const label = html(sampleDescription(v));
      return (
        '<button class="hour-sample' +
        (night ? ' night' : '') +
        (v.warning ? ' has-warning' : '') +
        '" data-time="' +
        at +
        '" aria-pressed="' +
        (at === s.time) +
        '" aria-label="' +
        label +
        '" title="' +
        label +
        '">' +
        '<span>' +
        localTime(at) +
        '</span><span>' +
        num(v.height) +
        '</span><span>' +
        num(v.period || null) +
        '</span><span class="energy">' +
        num(v.energy, 0) +
        '</span>' +
        directionCell(v) +
        crossingCell(v) +
        windCell(v) +
        '</button>'
      );
    })
    .join('');
  return (
    '<h3>' +
    shortDate(s.time, { day: 'numeric', month: 'long' }) +
    '<small>Шри-Ланка · UTC+5:30</small></h3>' +
    '<div class="hour-grid"><div class="hour-head"><div class="hour-jump">' +
    [7, 12, 17]
      .map(
        h =>
          '<button data-time="' +
          (start + h * HOUR) +
          '">' +
          { 7: 'Утро', 12: 'День', 17: 'Вечер' }[h] +
          ' ' +
          localTime(start + h * HOUR) +
          '</button>'
      )
      .join('') +
    '</div>' +
    '<div class="hour-columns" aria-hidden="true">' +
    '<span>Время</span><span>Прибой<br>м</span><span>Период<br>с</span><span>Энергия<br>кДж/м</span><span>Волны<br>от</span><span>Угол<br>°</span><span>Ветер<br>м/с</span>' +
    '</div></div>' +
    rows +
    '</div>' +
    levelsChart(s, forecast) +
    row('Восход / закат', solarButtons(s.solar))
  );
}
