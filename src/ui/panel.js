import { comparison, bindComparison } from './comparison.js';
import { BOTTOMS, SIDES } from '../break.js';
import { compass } from '../geo.js';
import { localTime, shortDate } from '../dates.js';
import { $, icon, num, units, link, html, bearing, directionIcon } from './format.js';

const names = {
  lankaGuide: 'LankaSurf · карта',
  surfAtlas: 'Surf Atlas',
  waveSafari: 'Wave Safari',
  saltyBed: 'SaltyBed',
  surfSouth: 'Surf South',
  surfForecast: 'Surf-Forecast',
  surfline: 'Surfline',
  lankaSurf: 'LankaSurf',
};
const text = (name, value) => '<div class="row"><span>' + name + '</span><span>' + value + '</span></div>';
const info = (name, caption, value, unit) =>
  '<div class="stat"><span class="field">' +
  icon(name) +
  caption +
  '</span><strong>' +
  (Number.isFinite(value) ? num(value) + ' <small>' + unit + '</small>' : '—') +
  '</strong></div>';
const anchor = (path, label) =>
  '<a target="_blank" rel="noopener noreferrer" href="./data/forecast/' + path + '.json">' + label + '</a>';

function reportLink(spot) {
  const ll = [spot.lat, spot.lon];
  return 'https://www.windy.com/' + ll.join('/') + '?waves,' + ll.join(',') + ',15';
}
function spotLinks(spot) {
  const items = Object.entries(spot.links).map(([id, url]) => link(url, names[id] ?? id));
  if (!spot.links.lankaSurf) items.push(link('https://lankasurf.com/ahangama-forecast', 'LankaSurf · район'));
  items.push(link(reportLink(spot), 'Windy'));
  items.push(
    link(
      'https://www.openstreetmap.org/?mlat=' +
        spot.lat +
        '&mlon=' +
        spot.lon +
        '#map=17/' +
        spot.lat +
        '/' +
        spot.lon,
      'OSM'
    )
  );
  items.push(
    link('https://www.google.com/maps/search/?api=1&query=' + spot.lat + ',' + spot.lon, 'Google Maps')
  );
  return '<div class="direct">' + items.join('') + '</div>';
}

function table(raw, index) {
  const sampleTime = raw.rows.find(r => r.sea || r.air);
  const stamp = sampleTime?.sea?.time ?? sampleTime?.air?.time;
  const wind = (v, angle) =>
    Number.isFinite(v) ? num(v, 2) + (Number.isFinite(angle) ? ' ' + compass(angle) : '') : '—';
  let markup =
    '<h3>Данные источников<small>' +
    (stamp ? shortDate(stamp) + ' · ' + localTime(stamp) : '') +
    '</small></h3>' +
    '<table><thead><tr><th>Источник</th><th>Волна, м</th><th>Период, с</th><th>Ветер, м/с</th></tr></thead><tbody>';
  for (const { id, name, air, sea, label, url } of raw.rows) {
    markup +=
      '<tr><td>' +
      link(index.sources[id + '-waves']?.url ?? index.sources[id + '-weather']?.url ?? url, name, label) +
      '</td><td title="Откуда приходит волна · ' +
      bearing(sea?.wave_direction) +
      '">' +
      num(sea?.wave_height, 2) +
      '</td><td>' +
      num(sea?.wave_period, 2) +
      '</td><td title="Ветер от ' +
      bearing(air?.wind_direction_10m) +
      '">' +
      wind(air?.wind_speed_10m, air?.wind_direction_10m) +
      '</td></tr>';
  }
  if (raw.met && index.sources.metno) {
    markup +=
      '<tr><td>' +
      link(index.sources.metno.url, 'MET Norway', 'Сверка ветра · ' + localTime(raw.met.time)) +
      '</td><td>—</td><td>—</td><td>' +
      wind(raw.met.wind_speed, raw.met.wind_from_direction) +
      '</td></tr>';
  }
  return (
    markup +
    '</tbody></table><p class="meta">Ближайший час по Шри-Ланке. Волны Hs в море, ветер на берегу. Модели через Open-Meteo. Точки запроса общие для района.</p>'
  );
}

function dataFiles(raw, index) {
  let out = '<details><summary>Исходные файлы JSON</summary>';
  for (const row of raw.rows) {
    const wind = row.id + '-weather',
      waves = row.id + '-waves';
    const refs = [];
    out +=
      '<p>' +
      html(row.name) +
      ' · волна с ' +
      bearing(row.sea?.wave_direction) +
      ', ветер с ' +
      bearing(row.air?.wind_direction_10m) +
      '</p>';
    if (index.sources[waves]) refs.push(anchor(waves, 'волны'));
    if (index.sources[wind]) refs.push(anchor(wind, 'ветер'));
    out += text(row.label, refs.join(' · ') || '—');
  }
  const other = ['ocean', 'metno', 'gdacs']
    .filter(id => index.sources[id])
    .map(id => anchor(id, { ocean: 'Уровень', metno: 'MET Norway', gdacs: 'GDACS' }[id]));
  return (
    out +
    '<p>' +
    other.join(' · ') +
    '</p><p>' +
    anchor('index', 'Запросы к API и время загрузки') +
    '</p></details>'
  );
}

export function panel(index, onSources, forecast, setTime) {
  const body = $('panel-body'),
    panel = $('spot-panel');
  const mobile = matchMedia('(max-width:800px)');
  function compact(flag) {
    panel.classList.toggle('compact', flag && mobile.matches);
    $('details-toggle').setAttribute('aria-expanded', String(!flag || !mobile.matches));
    $('details-toggle').disabled = !mobile.matches;
    $('details-toggle').title = mobile.matches ? 'Развернуть или свернуть прогноз' : '';
  }
  $('details-toggle').onclick = () => compact(!panel.classList.contains('compact'));
  mobile.addEventListener('change', () => compact(mobile.matches));
  function setOpen(open) {
    document.body.classList.toggle('panel-open', open);
    panel.hidden = !open;
    body.scrollTop = 0;
    compact(open);
  }
  function update(s) {
    const { raw, weather: w, spot, wave: b, time, light } = s;
    $('readout-title').textContent = spot.name;
    $('conditions').innerHTML = [
      ['waves', units(b.height, 'м')],
      ['timer', units(b.period, 'с')],
      ['wind', units(w.wind, 'м/с')],
    ]
      .map(([name, value]) => '<span>' + icon(name) + value + '</span>')
      .join('');
    if (panel.hidden) return;
    const night = !light.visible;
    const alerts = [];
    if (w.stormModels) alerts.push('Прогноз грозы · ' + w.stormModels + ' из ' + w.codeCount + ' моделей.');
    if (index.unavailable.length)
      alerts.push('Нет данных от части источников. ' + index.unavailable.map(html).join(', ') + '.');
    if (w.storms.length) alerts.push('GDACS сообщает о циклоне в регионе. Проверьте местные предупреждения.');
    if (w.storms.length || w.stormModels || w.gust > 21 || w.wind > 13)
      alerts.push(link('https://meteo.gov.lk/', 'Предупреждения метеослужбы'));
    if (b.windOnly) alerts.push('Морские данные недоступны. Показана лишь оценка ветрового волнения.');
    if (night) alerts.push('Солнце за горизонтом. Сёрферы скрыты.');
    else if (!b.surfers) alerts.push('При этих условиях модель не показывает сёрферов.');
    $('pin-name').textContent = spot.name;
    $('pin-subtitle').textContent =
      BOTTOMS[spot.bottom].label + ' · ' + SIDES[spot.side] + ' · ' + localTime(time);
    $('summary').innerHTML =
      info('waves', 'Прибой', b.height, 'м') +
      info('timer', 'Период', b.period, 'с') +
      info('wind', 'Ветер', w.wind, 'м/с');
    const expanded = Array.from(body.querySelectorAll('details')).map(el => el.open);
    const scroll = body.scrollTop;
    const sr = s.solar;
    body.innerHTML =
      (alerts.length ? '<p class="alert">' + alerts.join(' ') + '</p>' : '') +
      table(raw, index) +
      '<h3>Проверить спот</h3>' +
      spotLinks(spot) +
      '<p class="note">' +
      html(spot.note) +
      '</p>' +
      comparison(index.day, time, spot, forecast) +
      text('Координаты', spot.lat.toFixed(5) + '° N · ' + spot.lon.toFixed(5) + '° E') +
      text('Волна идёт на', directionIcon(b.toward) + bearing(b.toward)) +
      text('Ветер · ' + b.windType.toLowerCase(), bearing(w.windFrom)) +
      text('Вода / воздух', units(w.waterTemp, '°C', 0) + ' / ' + units(w.temperature, '°C', 0)) +
      text(
        'Восход / закат',
        '<button class="solar-link" id="panel-rise" aria-label="Показать восход">' +
          localTime(sr.sunrise) +
          '</button> / <button class="solar-link" id="panel-set" aria-label="Показать закат">' +
          localTime(sr.sunset) +
          '</button>'
      ) +
      '<details><summary>Параметры модели</summary>' +
      text('Частота волн', units(b.frequency, 'Гц', 3)) +
      text('Длина у пика', units(b.length, 'м')) +
      text('Скорость волны', units(b.speed, 'м/с')) +
      text('Свелл в море', units(w.swellHeight, 'м') + ' · ' + units(w.swellPeriod, 'с')) +
      text('Свелл приходит с', bearing(w.swellFrom)) +
      text('Оценка глубины у пика', b.depth > 0 ? units(b.depth, 'м') : '—') +
      text('Уровень моря от MSL', units(w.level, 'м', 2)) +
      text('Макс. порыв', units(w.gust, 'м/с')) +
      text('Разброс моделей Hs', units(w.spread, 'м', 2)) +
      '<p>Высота прибоя рассчитана от подошвы до гребня. Рост выпрямившегося сёрфера — 1,75 м. Число людей в сцене условное.</p></details>' +
      dataFiles(raw, index) +
      '<button class="text-link" id="source-guide">О расчёте и источниках</button>' +
      '<p class="meta">Сбор данных · ' +
      shortDate(Date.parse(index.fetchedAt)) +
      ' в ' +
      localTime(Date.parse(index.fetchedAt)) +
      '<br>Оценка для просмотра. Проверяйте условия на месте.</p>';
    Array.from(body.querySelectorAll('details')).forEach((el, i) => (el.open = !!expanded[i]));
    body.scrollTop = scroll;
    bindComparison(body, setTime);
    $('source-guide').onclick = onSources;
    $('panel-rise').onclick = () => {
      setTime(sr.sunrise, 'rise');
      compact(true);
    };
    $('panel-set').onclick = () => {
      setTime(sr.sunset, 'set');
      compact(true);
    };
  }
  return { update, setOpen };
}
