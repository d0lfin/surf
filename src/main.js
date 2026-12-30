import { DAY, windowFor } from './dates.js';
import { DEG, ROT, clamp } from './geo.js';
import { solarPosition, sunTimes } from './sun.js';
import { prepareSpot, breakAt } from './break.js';
import { readSnapshot } from './load.js';
import { makeForecast } from './forecast.js';
import { outsideCoast } from './scene/camera.js';
import { createWorld } from './scene/world.js';
import { $, attachIcons, switchIcon } from './ui/format.js';
import { timeline, defaultTime } from './ui/timeline.js';
import { compareDays } from './ui/comparison.js';
import { panel } from './ui/panel.js';
import { guide } from './ui/guide.js';
import { windLayer } from './ui/wind.js';
import { markers, spotSelector } from './ui/locations.js';
import { imagery } from './ui/imagery.js';

const mapVersion = new URL(import.meta.url).searchParams.get('v');
const packed = {
  'map/shore.bin': 3584 * 2048,
  'map/edge.bin': 3584 * 1280 * 4,
  'map/cover.bin': 1792 * 1024 * 4,
  'map/canopy.bin': 0,
};

async function read(path, version = '') {
  if (path.startsWith('map/') || path.startsWith('people/')) version = mapVersion;
  const url = './data/' + path + (version ? '?v=' + encodeURIComponent(version) : '');
  const response = await fetch(url, { cache: path.endsWith('index.json') ? 'no-cache' : 'default' });
  if (!response.ok) throw new Error('Не загружен файл ' + path + ' (' + response.status + ')');
  if (Object.hasOwn(packed, path) || path === 'people/surf.bin') {
    const bytes = await new Response(
      response.body.pipeThrough(new DecompressionStream('gzip'))
    ).arrayBuffer();
    if (path === 'people/surf.bin') return bytes;
    if (packed[path] ? bytes.byteLength !== packed[path] : !bytes.byteLength || bytes.byteLength % 6)
      throw Error('Повреждены данные карты в ' + path);
    if (path === 'map/canopy.bin') return new Int16Array(bytes);
    return new Uint8Array(bytes);
  }
  return path.endsWith('.json') ? response.json() : new Uint8Array(await response.arrayBuffer());
}

async function start() {
  const sourceList = read('sources.json', mapVersion);
  const canvas = $('view');
  const test = document.createElement('canvas').getContext('webgl2');
  const debug = test?.getExtension('WEBGL_debug_renderer_info');
  const cpu =
    debug && /swiftshader|llvmpipe|software/i.test(test.getParameter(debug.UNMASKED_RENDERER_WEBGL));
  test?.getExtension('WEBGL_lose_context')?.loseContext();
  const webgl = canvas.getContext('webgl2', {
    antialias: !cpu,
    alpha: false,
    powerPreference: 'high-performance',
  });
  const schedule = Promise.all([sourceList, read('forecast/index.json')]).then(([catalogue, manifest]) =>
    readSnapshot(catalogue, manifest, read)
  );
  const [
    rawSpots,
    local,
    hills,
    depth,
    island,
    relief,
    shore,
    edge,
    cover,
    canopy,
    catalogue,
    { index, data },
    people,
  ] = await Promise.all(
    [
      'spots.json',
      'map/local.json',
      'map/hills.bin',
      'map/depth.bin',
      'map/island.json',
      'map/relief.bin',
      'map/shore.bin',
      'map/edge.bin',
      'map/cover.bin',
      'map/canopy.bin',
    ]
      .map(path => read(path))
      .concat(sourceList, schedule, webgl && read('people/surf.bin'))
  );
  const forecast = makeForecast(catalogue, data);
  const spots = rawSpots.map(spot => prepareSpot(spot, depth));
  const assets = { local, hills, depth, island, relief, shore, edge, cover, canopy, people };
  const reference = windowFor(index.day);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let now = defaultTime(index.day);
  let id = 0,
    mode = 'map',
    state,
    world,
    paused = reduced,
    hidden = false;
  let request = 0,
    dirty = true,
    started = false,
    t = 0.7,
    lastFrame = null,
    toast;
  $('status').textContent = 'Строим побережье…';
  const actions = {
    redraw,
    topEdge: () => $('timeline').getBoundingClientRect().bottom,
    tracking: () => !world.flat && world.options.follow && !!world.options.shot,
    manual(orbit) {
      if (orbit && actions.tracking()) return;
      world.release?.();
      world.options.follow = false;
      activeMode('free');
    },
    constrain(v) {
      // The national terrain permits inspection of the whole island.
      const distance = clamp(v.range, 30, 960000);
      const east = Math.cos(ROT) * v.x - Math.sin(ROT) * v.z;
      const south = Math.sin(ROT) * v.x + Math.cos(ROT) * v.z;
      const x = clamp(east, -103000 - distance * 0.17, 180000 + distance * 0.17);
      const z = clamp(south, -436000 - distance * 0.1, 21500 + distance * 0.15);
      v.x = Math.cos(ROT) * x + Math.sin(ROT) * z;
      v.z = -Math.sin(ROT) * x + Math.cos(ROT) * z;
      if (outsideCoast(v)) v.range = Math.max(v.range, 4600);
    },
    minRange(v) {
      if (outsideCoast(v)) return 4600;
      if (actions.tracking()) return 2.45;
      const height = world.terrain.height(v.x, v.z);
      return height > 0 ? Math.max(33, height * 4.5) : 7;
    },
    zoom(range) {
      if (actions.tracking() && range > 32) actions.manual(false);
      redraw();
    },
  };
  if (webgl) {
    world = createWorld(canvas, assets, actions);
  } else {
    const { flatWorld } = await import('./scene/flat.js');
    world = flatWorld(canvas, assets, actions);
    $('mode').hidden = false;
    document.body.classList.add('flat');
  }
  world.resize(innerWidth, innerHeight);
  const controls = world.controls;
  const help = guide(catalogue, index);
  const timelineView = timeline(index, setTime, () => {
    if (started && mode === 'map' && !controls.flight && !controls.handControlled)
      controls.jump(cameraView('map'));
    else if (started && world.options.shot) world.shot(world.options.shot, false);
    redraw();
  });
  const info = panel(index, help.open, forecast, setTime, timelineView);
  const buttons = Array.from(document.querySelectorAll('[data-view]'));
  const labels = markers(world, spots, choose, () => {
    id = 0;
    update();
    preset('map');
  });
  const selector = spotSelector(spots, choose);
  const wind = windLayer(world);
  const photos = imagery(world, spots, read, n => {
    lastFrame = null;
    if (n !== undefined) {
      id = n;
      update();
      preset('coast', true);
    } else {
      remember();
      redraw();
    }
  });
  $('open-images').onclick = $('satellite').onclick = () => {
    selector.hide();
    photos.open(id);
  };
  let speedTime = 0;
  let slowMotion = false;
  let shotStart = 0,
    shotWeather;
  function setCycle(on) {
    speedTime = 0;
    $('cycle').checked = on;
    document.body.dataset.cycle = String(on);
    if (on && paused) pause(false);
    if (on && now >= reference.end) setTime(reference.start, 'cycle');
    timelineView.update(state);
    redraw();
  }

  function redraw() {
    dirty = true;
    if (started && !document.hidden && !request) request = requestAnimationFrame(loop);
  }
  function queue() {
    if (!document.hidden && !request) request = requestAnimationFrame(loop);
  }
  function loop(ms) {
    request = 0;
    if (document.hidden || $('imagery').open) return;
    if (world.busy?.()) {
      queue();
      return;
    }
    if (!paused && lastFrame !== null && ms - lastFrame < 1000 / 61 && !dirty) {
      queue();
      return;
    }
    if (!paused && lastFrame !== null) {
      const seconds = Math.min(3, Math.max(0, ms - lastFrame) / 1000);
      // On a slow renderer keep the push-off, landing and splash visible
      // in separate frames. The forecast clock still uses real seconds.
      t += world.options.shot ? Math.min(seconds, 0.093) * (slowMotion ? 0.5 : 1) : seconds;
      if ($('cycle').checked) {
        speedTime += seconds;
        const steps = Math.floor(speedTime / 0.5);
        if (steps > 0) {
          speedTime -= steps * 0.5;
          setTime(now + steps * 300000, 'cycle');
          if (now >= reference.end) setCycle(false);
        }
      }
    }
    lastFrame = ms;
    const wasDirty = dirty;
    dirty = false;
    const wasIsland = world.uniforms.island.value;
    const moving = world.draw(ms, t, !paused);
    if (mode === 'free' && wasIsland !== world.uniforms.island.value) showShots();
    // When freely exploring a reef, use the closest station for the detailed
    // displacement field and people. Keep an explicitly opened card pinned.
    const v = controls.view;
    if (mode === 'free' && !world.options.panel && v.range < 590 && !world.uniforms.island.value) {
      const dist = s => Math.hypot(s.x - v.x, s.z - v.z);
      let nearest = id;
      for (let i = 0; i < spots.length; i++) {
        if (dist(spots[i]) < dist(spots[nearest])) nearest = i;
      }
      if (nearest !== id && dist(spots[nearest]) + 26 < dist(spots[id])) {
        id = nearest;
        update();
      }
    }
    if (!hidden) wind.draw(state.weather, t);
    labels.draw(wasDirty);
    if (!paused || moving || dirty) queue();
  }
  function showShots() {
    const localView =
      mode === 'free'
        ? !world.uniforms.island.value
        : ['map', 'coast', 'beach', 'surf', 'wave'].includes(mode);
    $('surfer-scenes').hidden =
      world.flat || !localView || !world.options.surfers || !state.light.visible || !state.wave.surfers;
    $('surfer-shot').value = world.options.shot || '';
    $('surfer-scenes').dataset.closeup = String(!!world.options.shot);
    $('slow-motion').hidden = $('replay').hidden = !world.options.shot;
    $('surfer-shot').options[0].text = world.options.shot ? 'Общий план' : 'Движения сёрфера';
  }
  function activeMode(name) {
    world.options.shot = '';
    mode = name;
    for (const b of buttons) b.setAttribute('aria-pressed', String(name === b.dataset.view));
    document.body.dataset.camera = mode;
    showShots();
  }
  function notify(message) {
    clearTimeout(toast);
    $('notice').textContent = message;
    $('notice').hidden = false;
    toast = setTimeout(() => ($('notice').hidden = true), 3600);
  }
  function update() {
    const weather = forecast.at(now);
    const raw = forecast.rawAt(now);
    const waves = spots.map(s => breakAt(s, weather));
    const wave = waves[id],
      spot = spots[id];
    const light = solarPosition(now, spot.lat, spot.lon);
    const solar = sunTimes(now, spot.lat, spot.lon);
    light.visible = now >= solar.sunrise && now <= solar.sunset;
    // Changing only the date selects another column of the same table.
    const days =
      state?.spot === spot && (now - state.days[0].at) % DAY === 0
        ? state.days
        : compareDays(index.day, now, spot, forecast);
    state = { time: now, weather, raw, waves, wave, spot, id, light, solar, days };
    world.setWaves(wave, weather, waves);
    world.sunlight(light, weather);
    timelineView.update(state);
    info.update(state);
    selector.update(state);
    labels.update(state);
    document.body.dataset.daylight = light.visible ? 'day' : 'night';
    if (world.options.shot && (!light.visible || !wave.surfers)) preset(mode, true, true);
    showShots();
    redraw();
  }
  function setTime(next, action) {
    if (!Number.isFinite(next)) return;
    if (action !== 'cycle' && $('cycle').checked) setCycle(false);
    now = clamp(next, reference.start, reference.end);
    update();
    const solarView = action === 'rise' || action === 'set';
    if (solarView && world.flat) {
      preset('wave', false, true);
    } else if (solarView) {
      activeMode('sun');
      world.options.follow = false;
      const sun = state.light;
      controls.fly(
        { x: state.wave.x, z: state.wave.z, range: 57, pitch: 9 * DEG, yaw: sun.azimuth * DEG - ROT },
        1240
      );
    } else if (mode === 'wave' || mode === 'surf') {
      const v = cameraView(mode);
      Object.assign(controls.target, { x: v.x, z: v.z });
    }
    if (action !== 'cycle' || now >= reference.end) remember();
  }
  function setPanel(show) {
    world.options.panel = show;
    info.setOpen(show);
    redraw();
  }
  const cameraView = name => {
    const focus = name === 'map' ? state.spot : state.wave;
    return world.preset?.(name, focus) ?? controls.preset(name, focus, world.terrain);
  };
  function preset(name, instant = false, keepPanel = false) {
    selector.hide();
    if (!keepPanel) setPanel(false);
    activeMode(name);
    world.options.follow = name === 'wave';
    const target = cameraView(name);
    if (instant) controls.jump(target);
    else controls.fly(target, name === 'wave' ? 1620 : 1370);
    remember();
  }
  function choose(n, instant = false) {
    id = n;
    setPanel(true);
    update();
    preset('wave', instant, true);
  }
  function remember() {
    if (!started || $('imagery').open) return;
    const url = new URL(location.href);
    if (world.options.shot) {
      url.hash = state.spot.id + '?shot=' + world.options.shot + '&time=' + now;
    } else if (world.options.panel) {
      url.hash = state.spot.id + '?time=' + now;
    } else if (['coast', 'beach', 'road', 'surf'].includes(mode)) {
      url.hash = state.spot.id + '?view=' + mode + '&time=' + now;
    } else url.hash = '';
    if (url.href !== location.href) history.replaceState(null, '', url);
  }
  function readHash() {
    const [key, search] = location.hash.slice(1).split('?');
    const n = spots.findIndex(s => s.id === key);
    if (n === -1) return false;
    const params = new URLSearchParams(search);
    const stamp = Number(params.get('time'));
    if (stamp >= reference.start && stamp <= reference.end) now = stamp;
    const view = params.get('view');
    const shot = params.get('shot');
    if (shot && !world.flat && Array.from($('surfer-shot').options).some(o => o.value === shot)) {
      id = n;
      update();
      if (state.light.visible && state.wave.surfers && world.options.surfers) viewShot(shot);
      else preset('wave', true);
    } else if (['coast', 'beach', 'road', 'surf', 'satellite'].includes(view)) {
      id = n;
      update();
      preset(view === 'satellite' ? 'coast' : view, true);
      if (view === 'satellite') photos.open(n, params.get('date'));
    } else choose(n, !started);
    return true;
  }
  function pause(on) {
    paused = on;
    if (started && on) remember();
    lastFrame = null;
    switchIcon($('pause'), on ? 'play' : 'pause');
    const label = on ? 'Продолжить' : 'Пауза';
    $('pause').title = label + ' (пробел)';
    $('pause').setAttribute('aria-label', label);
    redraw();
  }
  function clean(on) {
    selector.hide();
    hidden = on;
    $('interface').hidden = on;
    $('restore').hidden = !on;
    if (!on) redraw();
  }
  for (const button of buttons) button.onclick = () => preset(button.dataset.view);
  $('home').onclick = () => {
    id = 0;
    update();
    preset('map');
  };
  $('readout').onclick = () => choose(id);
  $('close-panel').onclick = () => {
    setPanel(false);
    remember();
  };
  $('share').onclick = async () => {
    remember();
    try {
      await navigator.clipboard.writeText(location.href);
      notify('Ссылка на спот и время скопирована');
    } catch {
      notify('Ссылка на этот спот и время в адресной строке');
    }
  };
  $('pause').onclick = () => pause(!paused);
  $('hide').onclick = () => clean(true);
  $('restore').onclick = () => clean(false);
  $('closer').onclick = () => controls.zoom(0.58);
  $('farther').onclick = () => controls.zoom(1 / 0.58);
  $('compass').onclick = () => {
    world.release?.();
    activeMode('free');
    world.options.follow = false;
    controls.fly({ ...controls.view, yaw: -ROT, pitch: Math.max(controls.view.pitch, 40 * DEG) }, 680);
  };
  $('cycle').onchange = event => {
    setCycle(event.target.checked);
    selector.hide();
    if (event.target.checked) notify('Час за 6 секунд · остановить можно ползунком времени');
  };
  $('show-wind').onchange = event => {
    const v = controls.view;
    if (event.target.checked && (world.uniforms.island.value || v.range <= 120 || v.pitch <= 0.3))
      preset('map');
    selector.hide();
    redraw();
  };
  $('show-spots').onchange = redraw;
  $('show-reef').onchange = e => {
    world.uniforms.showReef.value = Number(e.target.checked);
    if (e.target.checked && world.uniforms.island.value) preset('map');
    redraw();
  };
  function viewShot(name) {
    if (!name) return preset(mode);
    selector.hide();
    setPanel(false);
    activeMode(['walk', 'warm', 'enter'].includes(name) ? 'beach' : 'wave');
    world.shot(name, true, t);
    shotStart = t;
    shotWeather = state;
    lastFrame = null;
    showShots();
    remember();
    redraw();
  }
  $('surfer-shot').onchange = e => {
    viewShot(e.target.value);
    if (!e.target.matches(':focus-visible')) e.target.blur();
  };
  $('slow-motion').onclick = () => {
    slowMotion = !slowMotion;
    $('slow-motion').setAttribute('aria-pressed', String(slowMotion));
    $('slow-motion').title = slowMotion ? 'Вернуть обычную скорость' : 'Замедлить вдвое';
    redraw();
  };
  $('replay').onclick = () => {
    // Rewind the same person, set and pose, including when the user has
    // orbited to check the opposite side. A new forecast needs a fresh cue.
    if (shotWeather !== state) return viewShot(world.options.shot);
    t = shotStart;
    lastFrame = null;
    redraw();
  };
  $('show-surfers').onchange = e => {
    world.options.surfers = e.target.checked;
    if (world.options.shot) preset(mode, true);
    showShots();
    redraw();
  };
  window.addEventListener('keydown', e => {
    if (e.defaultPrevented || $('guide').open || $('imagery').open) return;
    if (e.key === 'Escape') {
      if (hidden) clean(false);
      else if (!$('layer-list').hidden || !$('spot-list').hidden) selector.hide();
      else if (world.options.panel) {
        setPanel(false);
        remember();
      }
      return;
    }
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.altKey || e.ctrlKey || e.metaKey)
      return;
    if (paused && world.options.shot && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      t += (e.key === 'ArrowRight' ? 1 : -1) / 30;
      redraw();
    }
    if (e.code === 'Space') {
      if (e.target.matches('button:focus-visible, summary, a')) return;
      e.preventDefault();
      pause(!paused);
    }
    if (e.code === 'KeyH') clean(!hidden);
    if (e.key === '+' || e.key === '=') controls.zoom(0.65);
    if (e.key === '-') controls.zoom(1 / 0.65);
    if (/^[1-7]$/.test(e.key)) {
      const button = buttons[Number(e.key) - 1];
      if (button.getClientRects().length) preset(button.dataset.view);
    }
  });
  window.addEventListener('resize', () => {
    world.resize(innerWidth, innerHeight);
    if (world.options.shot) world.shot(world.options.shot, false);
    else if (mode !== 'free' && mode !== 'sun') controls.jump(cameraView(mode));
    redraw();
  });
  window.addEventListener('hashchange', () => {
    if ($('imagery').open && !location.hash.includes('view=satellite')) $('imagery').close();
    if (!readHash()) preset('map');
  });
  document.addEventListener('visibilitychange', () => {
    lastFrame = null;
    if (document.hidden) {
      cancelAnimationFrame(request);
      request = 0;
    } else redraw();
  });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    notify('Графический контекст потерян. Восстанавливаем карту…');
  });
  canvas.addEventListener('webglcontextrestored', () => location.reload());
  // A direct link to a close-up needs the timeline's actual height
  // when calculating the initial camera, especially on narrow screens.
  $('interface').hidden = false;
  if (!readHash()) {
    update();
    preset('map', true);
  }
  pause(paused);
  world.draw(performance.now(), t);
  started = true;
  $('loading').hidden = true;
  labels.draw(true);
  document.body.dataset.ready = 'true';
  document.fonts.ready.then(redraw);
  redraw();
}

attachIcons();
$('retry').onclick = () => location.reload();
start().catch(error => {
  console.error(error);
  $('status').textContent = 'Не удалось построить карту. ' + error.message;
  $('retry').hidden = false;
});
