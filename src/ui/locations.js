import { $, html, units } from './format.js';
import { settlements } from '../scene/island.js';
import { ROT } from '../geo.js';

function matches(label, query) {
  const clean = s => s.toLowerCase().replace(/[^a-z0-9а-я]/gi, '');
  return clean(label).includes(clean(query));
}
export function spotSelector(spots, select) {
  const popups = [
    ['spots', 'spot-list'],
    ['layers', 'layer-list'],
  ];
  function hide() {
    for (const [id, pop] of popups) {
      $(id).setAttribute('aria-expanded', 'false');
      $(pop).hidden = true;
    }
  }
  for (const [id, pop] of popups) {
    $(id).onclick = () => {
      const open = $(pop).hidden;
      hide();
      $(id).setAttribute('aria-expanded', String(open));
      $(pop).hidden = !open;
      if (pop === 'spot-list' && open) {
        $('query').value = '';
        filter();
        $('results').scrollTop = 0;
        if (!matchMedia('(pointer:coarse)').matches) $('query').focus();
      }
    };
  }
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('.popover,#layers,#spots')) hide();
  });
  $('close-list').onclick = hide;
  const list = $('results'),
    rows = [];
  $('total').textContent = spots.length;
  for (const [i, s] of spots.entries()) {
    const btn = document.createElement('button');
    btn.innerHTML =
      '<span><strong>' +
      html(s.name) +
      '</strong>' +
      (s.also ? '<small>' + html(s.also) + '</small>' : '') +
      '</span><span class="forecast-height"></span>';
    btn.onclick = () => {
      hide();
      select(i);
    };
    list.appendChild(btn);
    rows.push(btn);
  }
  const empty = document.createElement('p');
  empty.hidden = true;
  empty.textContent = 'Такого спота нет в списке.';
  list.appendChild(empty);
  function filter() {
    const q = $('query').value.trim();
    let hits = 0;
    rows.forEach((b, i) => {
      const s = spots[i];
      b.hidden = !!q && !matches(s.name + ' ' + (s.also ?? ''), q);
      if (!b.hidden) hits++;
    });
    empty.hidden = hits !== 0;
  }
  $('query').oninput = filter;
  $('query').onkeydown = event => {
    const first = rows.find(btn => !btn.hidden);
    if (event.key === 'Enter') first?.click();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      first?.focus();
    }
  };
  function update(s) {
    rows.forEach((b, i) => {
      b.lastElementChild.textContent = s.waves[i].hasHeight ? units(s.waves[i].height, 'м') : '—';
      b.setAttribute('aria-current', String(i === s.id));
    });
  }
  return { update, hide };
}

// Project each pin into CSS pixels and reserve its label rectangle. Priority
// changes with zoom, keeping the chosen location visible in a dense line-up.
export function markers(world, spots, select, home) {
  const layer = $('markers');
  function add(name, action) {
    const e = document.createElement(action ? 'button' : 'span');
    e.className = action ? 'pin' : 'town';
    e.innerHTML = '<span>' + html(name) + '</span>' + (action ? '<small></small>' : '');
    if (action) e.onclick = action;
    e.hidden = true;
    layer.appendChild(e);
    return e;
  }
  const pins = spots.map((s, i) => add(s.name, () => select(i)));
  const country = add('Ахангама', home);
  country.className = 'pin island';
  const towns = settlements.map(t => add(t.name));
  let current = 0,
    all = [];
  function update(s) {
    current = s.id;
    all = spots
      .map((spot, i) => ({ i, score: spot.priority + (i === s.id ? 99 : 0) }))
      .sort((a, b) => b.score - a.score);
    pins.forEach((el, i) => {
      const v = s.waves[i].hasHeight ? units(s.waves[i].height, 'м') : '—';
      el.lastElementChild.textContent = v;
      el.setAttribute('aria-label', spots[i].name + ', прибой ' + v);
      el.classList.toggle('is-active', i === current);
    });
  }
  const hide = el => {
    if (!el.hidden) el.hidden = true;
  };
  let previous = '';
  function draw(force = false) {
    const { view: v, width: w, height: h } = world.controls;
    const d = v.range;
    const phi = -(v.yaw + ROT);
    $('compass').querySelector('svg').style.transform = 'rotate(' + phi + 'rad)';
    const display = $('show-spots').checked;
    const key = [w, h, v.x, v.z, d, v.yaw, v.pitch, current, display, world.options.panel].join('|');
    if (!force && previous === key) return;
    previous = key;
    const small = w <= 800;
    const national =
      world.uniforms.island.value > 0.5 && (d > 10500 || Math.abs(v.x) > 7700 || Math.abs(v.z) > 4200);
    const hidden = !display || d < 107;
    const obstacles = [];
    if (!hidden)
      for (const id of [
        'timeline',
        'tools',
        'map-tools',
        'surfer-scenes',
        'satellite',
        'spot-panel',
        'presets',
        'readout',
        'solar',
        'spots',
        'home',
        'stale',
        'wind-key',
      ]) {
        const el = $(id);
        if (el.hidden || getComputedStyle(el).visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        if (r.width) obstacles.push([r.left - 7, r.top - 4, r.right + 7, r.bottom + 5]);
      }
    function label(el, at, width, stem = 0) {
      const xy = world.project(at.x, at.z, at.elev ?? 0);
      const town = el.classList.contains('town');
      // A vertical badge can hit the camera selector below the south coast
      // on short screens. Keep its dot anchored and draw the label to the west.
      const sideways = el === country && h < 620;
      if (el === country) el.classList.toggle('sideways', sideways);
      const high = sideways ? 34 : town ? 17 : stem + (small ? 54 : 62);
      const x = Math.round(xy.x) - (sideways ? width / 2 - 5 : 0);
      const y = Math.round(xy.y) - (sideways ? high / 2 : town ? 6 : 5);
      const left = x - width * 0.5,
        right = x + width * 0.5;
      if (
        !xy.visible ||
        left < 3 ||
        right > w - 3 ||
        y < 5 ||
        y + high > h - 3 ||
        obstacles.some(([l, t, r, b]) => left < r && right > l && y < b && y + high > t)
      ) {
        hide(el);
        return false;
      }
      obstacles.push([left - 9, y - 7, right + 9, y + high + 5]);
      el.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) translateX(-50%)';
      el.style.setProperty('--stem', stem + 'px');
      el.hidden = false;
      return true;
    }
    if (!national || hidden) {
      hide(country);
      towns.forEach(hide);
    }
    if (national && !hidden) {
      pins.forEach(hide);
      const ok = label(country, { x: 0, z: 165 }, 124, small ? 12 : 19);
      settlements.forEach((t, i) => {
        if ((d > 319000 && i >= 5) || (d > 132000 && i > 8) || (i === 1 && !ok)) hide(towns[i]);
        else label(towns[i], { ...t, elev: i === 4 ? 3300 : 30 }, t.name.length * 7 + 18);
      });
      return;
    }
    for (const { i } of all) {
      const el = pins[i];
      if (hidden || (world.options.panel && i === current && d < 580)) {
        hide(el);
        continue;
      }
      const width = Math.max(small ? 88 : 106, spots[i].name.length * (small ? 7.25 : 8.7) + 18);
      const stem = d > 3900 || h <= 480 ? 19 : (i === current ? 47 : 34) + (i % 3) * 5;
      label(el, spots[i], width, stem);
    }
  }
  return { update, draw };
}
