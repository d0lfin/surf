import { frames } from './frames.js';

const el = id => document.getElementById(id);
const select = el('scene'),
  split = el('split'),
  frame = el('frame');
const buttons = [...document.querySelectorAll('[data-split]')];
const site = new URL('../', location.href).href;
function divide(v) {
  split.value = v;
  const n = split.valueAsNumber;
  frame.style.setProperty('--pos', n + '%');
  el('rule').hidden = n === 0 || n === 100;
  const left = (n * frame.clientWidth) / 100;
  document.querySelector('.before').hidden = left < 95;
  document.querySelector('.after').hidden = frame.clientWidth - left < 104;
  for (const button of buttons)
    button.setAttribute('aria-pressed', String(Number(button.dataset.split) === n));
  split.setAttribute('aria-valuetext', 'До ' + n + '%, после ' + (100 - n) + '%');
}

let request = 0;
function loadImage(path) {
  const img = new Image();
  img.src = path;
  return img.decode().then(() => img);
}
async function change(index, remember = true) {
  const token = ++request;

  const n = (index + frames.length) % frames.length;
  const view = frames[n];
  select.selectedIndex = n;
  el('web').href = site + (view.mode ? '#' + view.spot + '?view=' + view.mode + '&time=1798173000000' : '');
  el('sat').href = site + '#' + view.spot + '?view=satellite&date=20261130';
  el('count').textContent = String(n + 1).padStart(2, '0') + ' / ' + String(frames.length).padStart(2, '0');
  el('comment').textContent = view.note;

  if (remember) history.replaceState(null, '', '#' + view.key);
  // Wait for the pair so a slow request can't mix different viewpoints.
  frame.setAttribute('aria-busy', 'true');
  el('loading').textContent = 'Загружаем кадры…';
  el('status').hidden = false;
  el('retry').hidden = true;
  const [before, after] = await Promise.all([
    loadImage('./' + view.key + '-old.webp'),
    loadImage('./' + view.key + '-new.webp'),
  ]).catch(() => []);
  if (token !== request) return;
  frame.setAttribute('aria-busy', 'false');
  if (!before || !after) {
    el('loading').textContent = 'Не удалось загрузить кадры';
    el('retry').hidden = false;
    return;
  }
  el('status').hidden = true;
  for (const side of ['new', 'old']) {
    el(side).src = side === 'old' ? before.src : after.src;
    el(side).alt = view.title + (side === 'old' ? ' до обновления' : ' после обновления');
  }
  divide(split.value);
}
frames.forEach((v, i) => select.add(new Option(v.title, i)));
select.onchange = () => change(select.selectedIndex);
el('prev').onclick = () => change(select.selectedIndex - 1);
el('next').onclick = () => change(select.selectedIndex + 1);
split.oninput = () => divide(split.value);
buttons.forEach(b => (b.onclick = () => divide(b.dataset.split)));
window.addEventListener('resize', () => divide(split.value));
el('retry').onclick = () => change(select.selectedIndex);
function readHash() {
  const index = frames.findIndex(v => v.key === location.hash.slice(1));
  change(Math.max(0, index), false);
}
window.addEventListener('hashchange', readHash);
readHash();
