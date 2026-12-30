import { comparison, bindComparison } from './comparison.js';
import { hourly, levelsChart, row as text, systems, windAndSea } from './conditions.js';
import { BOTTOMS, SIDES } from '../break.js';
import { highWind } from '../forecast.js';
import { compass } from '../geo.js';
import { localTime, shortDate } from '../dates.js';
import { $, icon, num, units, link, html, bearing, directionIcon, travelArrow } from './format.js';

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

function modelDetails({ weather: w, wave: b }) {
  return (
    '<details><summary>Параметры модели</summary>' +
    text('Высота в море, Hs', units(w.height, 'м', 2)) +
    text('Пиковый период', units(w.peakPeriod, 'с')) +
    text('Среднее направление от', bearing(w.waveFrom)) +
    text('Первый свелл по моделям', units(w.swellHeight, 'м', 2) + ' · ' + units(w.swellPeriod, 'с')) +
    text('Свелл приходит с', bearing(w.swellFrom)) +
    text('Энергия в море', units(w.energy, 'кДж/м', 0)) +
    text('Поток в море', units(w.power, 'кВт/м', 2)) +
    text('Поток к споту', units(b.power, 'кВт/м', 2)) +
    text('Частота волн', units(b.frequency || null, 'Гц', 3)) +
    text('Длина у пика', units(b.length || null, 'м')) +
    text('Скорость волны', units(b.speed || null, 'м/с')) +
    text('Глубина у пика', units(b.depth || null, 'м')) +
    text('Давление', units(w.pressure, 'гПа', 0)) +
    text('Разброс моделей Hs', units(w.spread, 'м', 2)) +
    '<p>Высота прибоя рассчитана от подошвы до гребня. Рост выпрямившегося сёрфера — 1,75 м. Число людей в сцене условное.</p></details>'
  );
}

function warnings({ weather: w, wave: b, light }, index, section) {
  const alerts = [];
  if (w.stormModels) alerts.push('Прогноз грозы · ' + w.stormModels + ' из ' + w.codeCount + ' моделей.');
  if (index.unavailable.length)
    alerts.push('Нет данных от части источников. ' + index.unavailable.map(html).join(', ') + '.');
  if (w.storms.length) alerts.push('GDACS сообщает о циклоне в регионе. Проверьте местные предупреждения.');
  if (highWind(w)) alerts.push('Сильный ветер или порывы.');
  if (w.storms.length || w.stormModels || highWind(w))
    alerts.push(link('https://meteo.gov.lk/', 'Предупреждения метеослужбы'));
  if (!b.hasHeight) alerts.push('Недостаточно данных для оценки прибоя.');
  else if (b.windOnly) alerts.push('Морские данные недоступны. Показана лишь оценка ветрового волнения.');
  // Keep the selected hour in view at night. Scene visibility belongs to
  // the spot description, while weather and data alerts apply to every tab.
  if (section === 'conditions') {
    if (!light.visible) alerts.push('Солнце за горизонтом. Сёрферы скрыты.');
    else if (!b.surfers) alerts.push('При этих условиях модель не показывает сёрферов.');
  }
  return alerts.length ? '<p class="alert">' + alerts.join(' ') + '</p>' : '';
}

function conditions(s, forecast, near) {
  const { wave, spot, weather } = s;
  return (
    systems(s, near) +
    text('Поток к споту', units(wave.power, 'кВт/м', 2)) +
    text('Волна у пика идёт на', wave.height > 0 ? directionIcon(wave.toward) + bearing(wave.toward) : '—') +
    text('В море, Hs / период', units(weather.height, 'м', 2) + ' / ' + units(weather.period, 'с')) +
    windAndSea(s) +
    levelsChart(s, forecast) +
    comparison(s.days, s.time) +
    '<h3>О споте</h3><p class="note">' +
    html(spot.note) +
    '</p>' +
    spotLinks(spot) +
    modelDetails(s) +
    '<button class="text-link" id="model-guide">Как рассчитан прогноз</button>' +
    '<p class="meta">Оценка модели. Проверяйте условия на месте.</p>'
  );
}

function sources(s, index) {
  const { raw, spot, weather: w } = s;
  return (
    table(raw, index) +
    text('Моделей волн / ветра', w.waveCount + ' / ' + w.windCount) +
    text('Разброс моделей Hs', units(w.spread, 'м', 2)) +
    text('Разбивка на волны', s.wave.systems.length ? html(w.systemSource) : '—') +
    dataFiles(raw, index) +
    '<h3>Проверить спот</h3>' +
    text('Координаты', spot.lat.toFixed(5) + '° N · ' + spot.lon.toFixed(5) + '° E') +
    spotLinks(spot) +
    '<h3>Прогноз по району</h3><div class="direct">' +
    link('https://www.windfinder.com/forecast/ahangama', 'Windfinder · Ахангама') +
    link('https://www.swellnet.com/forecasts/sri-lanka/galle', 'Swellnet · Галле') +
    '</div>' +
    '<button class="text-link" id="source-guide">О расчёте и источниках</button>' +
    '<p class="meta">Сбор данных · ' +
    shortDate(Date.parse(index.fetchedAt)) +
    ' в ' +
    localTime(Date.parse(index.fetchedAt)) +
    ' по Шри-Ланке.</p>'
  );
}

export function panel(index, openGuide, forecast, setTime, timelineView) {
  const body = $('panel-body'),
    panel = $('spot-panel');
  const mobile = matchMedia('(max-width:800px)');
  const tight = matchMedia('(max-height:490px), (max-width:800px) and (max-height:740px)');
  const sections = [...$('panel-nav').querySelectorAll('button')];
  let section = 'conditions',
    near = false,
    state;

  function compact(flag) {
    const canFold = mobile.matches || tight.matches;
    panel.classList.toggle('compact', canFold && flag);
    $('details-toggle').setAttribute('aria-expanded', String(!canFold || !flag));
    $('details-toggle').disabled = !canFold;
    $('details-toggle').title = canFold ? 'Развернуть или свернуть прогноз' : '';
  }
  // On short screens one tap switches between the day grid and details.
  const fullGrid = () => tight.matches && !$('timeline').classList.contains('collapsed');
  $('details-toggle').onclick = () => {
    const opening = panel.classList.contains('compact');
    if (opening && fullGrid()) timelineView.expand(false);
    compact(!opening);
  };
  $('forecast-toggle').addEventListener('click', () => {
    if (fullGrid()) compact(true);
  });
  const adapt = () => compact(mobile.matches || fullGrid());
  mobile.addEventListener('change', adapt);
  tight.addEventListener('change', adapt);
  function setOpen(open) {
    document.body.classList.toggle('panel-open', open);
    panel.hidden = !open;
    body.scrollTop = 0;
    section = 'conditions';
    near = false;
    adapt();
  }

  function showHour() {
    const active = body.querySelector('.hour-sample[aria-pressed=true]');
    if (!active || !body.clientHeight) return;
    const head =
      body.querySelector('.hour-head').offsetHeight || body.querySelector('.hour-columns').offsetHeight;
    const row = active.getBoundingClientRect();
    // Align whole rows below the pinned headings.
    const above = Math.max(0, Math.round((body.clientHeight - head - row.height) / (2 * row.height)));
    body.scrollTop += row.top - body.getBoundingClientRect().top - head - above * row.height;
  }
  for (const [id, event] of [
    ['hour', 'input'],
    ['now', 'click'],
  ]) {
    $(id).addEventListener(event, () => {
      if (section === 'hours' && !body.querySelector('.alert')) showHour();
    });
  }

  function render(reset = false) {
    const s = state;
    const expanded = reset
      ? []
      : Array.from(body.querySelectorAll('details[open] summary'), el => el.textContent);
    const scroll = reset ? 0 : body.scrollTop;
    for (const button of sections)
      button.setAttribute('aria-pressed', String(button.dataset.section === section));
    const content =
      section === 'sources'
        ? sources(s, index)
        : section === 'hours'
          ? hourly(s, forecast)
          : conditions(s, forecast, near);
    body.innerHTML = warnings(s, index, section) + content;
    for (const details of body.querySelectorAll('details'))
      details.open = expanded.includes(details.querySelector('summary').textContent);
    body.scrollTop = scroll;
    if (section === 'conditions') bindComparison(body, setTime);
  }
  for (const button of sections) {
    button.onclick = () => {
      section = button.dataset.section;
      render(true);
      if (section === 'hours' && !body.querySelector('.alert')) showHour();
    };
  }
  body.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.zone) {
      near = button.dataset.zone === 'break';
      const focus = button.matches(':focus-visible');
      render();
      if (focus) body.querySelector('[data-zone][aria-pressed=true]')?.focus({ preventScroll: true });
    }
    if (button.id === 'source-guide') openGuide('sources');
    if (button.id === 'model-guide') openGuide('model');
    if (button.id === 'panel-rise' || button.id === 'panel-set') {
      const rise = button.id === 'panel-rise';
      setTime(rise ? state.solar.sunrise : state.solar.sunset, rise ? 'rise' : 'set');
      compact(true);
    }
    if (button.dataset.time) {
      const hour = button.classList.contains('hour-sample');
      const focus = button.matches(':focus-visible');
      const jump = button.parentElement.classList.contains('hour-jump');
      const stamp = button.dataset.time;
      setTime(Number(stamp));
      const selector = hour || jump ? '.hour-sample' : '.turns button';
      const target = body.querySelector(selector + '[data-time="' + stamp + '"]');
      if (jump) showHour();
      if (focus) target?.focus({ preventScroll: true });
    }
  });

  function update(s) {
    const { weather: w, spot, wave: b, time } = s;
    const reset = state?.spot !== spot;
    state = s;
    $('readout-title').textContent = spot.name;
    $('conditions').innerHTML = [
      ['waves', units(b.hasHeight ? b.height : null, 'м')],
      ['timer', units(b.period || null, 'с')],
      ['wind', units(w.wind, 'м/с')],
    ]
      .map(([name, value]) => '<span>' + icon(name) + value + '</span>')
      .join('');
    if (panel.hidden) return;
    $('pin-name').textContent = spot.name;
    $('pin-subtitle').textContent =
      BOTTOMS[spot.bottom].label + ' · ' + SIDES[spot.side] + ' · ' + shortDate(time) + ' ' + localTime(time);
    const wind = b.windSide
      ? '<span class="air-speed ' + b.windSide + '">' + travelArrow(w.windFrom) + '</span>'
      : '';
    $('summary').innerHTML =
      info('waves', 'Прибой', b.hasHeight ? b.height : null, 'м') +
      info('timer', 'Период', b.period || null, 'с') +
      info('wind', 'Ветер' + wind, w.wind, 'м/с');
    $('summary').lastElementChild.title = b.windType + (b.windSide ? ' · ' + bearing(w.windFrom) : '');
    render(reset);
  }
  return { update, setOpen };
}
