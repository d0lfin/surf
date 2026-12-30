import { compass, wrap } from '../geo.js';
export const $ = id => document.getElementById(id);
export function icon(name, extra = '') {
  return (
    '<svg class="icon ' +
    extra +
    '" aria-hidden="true"><use href="./assets/icons.svg#' +
    name +
    '"></use></svg>'
  );
}
export function attachIcons() {
  for (const node of document.querySelectorAll('[data-icon]')) {
    const name = node.id;
    const template = document.createElement('template');
    template.innerHTML = icon(node.dataset.icon);
    const el = template.content.firstElementChild;
    if (name) el.id = name;
    node.replaceWith(el);
  }
}
export function switchIcon(el, name) {
  el.querySelector('use').setAttribute('href', './assets/icons.svg#' + name);
}
export function html(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
export function link(url, text, info = '') {
  const clean = new URL(url, location.href);
  if (clean.protocol !== 'https:' && clean.origin !== location.origin) return html(text);
  return (
    '<a rel="noopener noreferrer" target="_blank" href="' +
    html(clean.href) +
    '" title="' +
    html(info || text) +
    '">' +
    html(text) +
    icon('arrow-up-right', 'ext') +
    '</a>'
  );
}
export const num = (v, n = 1) => (Number.isFinite(v) ? v.toFixed(n).replace('.', ',') : '—');
export const units = (v, unit, n = 1) => (Number.isFinite(v) ? num(v, n) + ' ' + unit : '—');
export const bearing = v => (Number.isFinite(v) ? compass(v) + ' ' + (Math.round(v) % 360) + '°' : '—');
export const degrees = value => (Number.isFinite(value) ? (Math.round(value) % 360) + '°' : '—');
export const levelTrend = change =>
  !Number.isFinite(change)
    ? ''
    : Math.abs(change) < 0.005
      ? 'без изменений'
      : change > 0
        ? 'растёт'
        : 'падает';
// Like the wind overlay, arrows point along travel. A numeric bearing next
// to an arrow is the meteorological direction of origin.
export const travelArrow = from => (Number.isFinite(from) ? directionIcon(wrap(from + 180)) : '');
export const crossLabel = cross => {
  if (!cross) return 'Нет второй системы';
  if (cross.share < 0.1) return 'Слабая вторая волна';
  if (cross.angle < 15) return 'Почти параллельно';
  if (cross.angle < 45) return 'Под углом';
  if (cross.angle < 135) return 'Поперечные волны';
  return 'Встречные волны';
};
export const directionIcon = degrees =>
  Number.isFinite(degrees)
    ? '<span style="display:inline-block;transform:rotate(' +
      degrees +
      'deg)">' +
      icon('arrow-up') +
      '</span>'
    : '';
export function weatherSymbol(code, daylight) {
  if (code >= 95) return 'cloud-lightning';
  if (code >= 60) return 'cloud-rain';
  if (code >= 51) return 'cloud-drizzle';
  if (code >= 45) return 'cloud-fog';
  if (code >= 3) return 'cloud';
  return daylight ? (code >= 1 ? 'cloud-sun' : 'sun') : code >= 1 ? 'cloud-moon' : 'moon';
}
