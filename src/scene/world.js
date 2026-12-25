import * as T from '../../vendor/three/three.module.min.js';
import { DEG, ROT, smooth, clamp } from '../geo.js';
import { solarPosition } from '../sun.js';
import { noiseTile, sky, uniform } from './common.js';
import { groundData, makeGround } from './ground.js';
import { shoreCache, dissolve } from './cache.js';
import { makeSunMap } from './light.js';
import { landscape } from './landscape.js';
import { ocean, preservePhase, waveCycle } from './ocean.js';
import { nationalMap } from './island.js';
import { shoreShot, shotPhase } from './people/swell.js';
import { readPeople } from './people/model.js';
import { lineUp } from './surfers.js';
import { Viewport, islandScale } from './camera.js';

const vec = (r = 1, g = 1, b = 1) => new T.Vector3(r, g, b);

export function createWorld(canvas, assets, events) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const software =
    ext && /swiftshader|llvmpipe|software/i.test(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  const low = software || matchMedia('(max-width: 720px)').matches;
  const scene = new T.Scene();
  const base = new T.Scene();
  // The MSAA shore target stores partially covered silhouettes. Resolve
  // those samples against horizon haze before compositing sky and water.
  base.background = new T.Color();
  const camera = new T.PerspectiveCamera(43, 1, 1, 50000);
  const cache = shoreCache(renderer, base, camera);
  const blend = dissolve(renderer);
  const controls = new Viewport(canvas, events);
  const u = {
    sun: uniform(vec()),
    skyLow: uniform(vec()),
    fogTint: uniform(vec()),
    sunlight: uniform(vec()),
    time: uniform(0),
    day: uniform(1),
    warm: uniform(0),
    cloud: uniform(0.25),
    range: uniform(2400),
    island: uniform(0),
    noiseMap: uniform(noiseTile()),
    px: uniform(1200),
  };
  const sunMap = makeSunMap(renderer, u, low);
  const sea = ocean(u, low);
  const options = { surfers: true, panel: false, follow: true, shot: '' };
  let current,
    framing = 0,
    lastTime = 0;
  function setWaves(w, weather, stations) {
    current = preservePhase(current, w, lastTime);
    sea.setWaves(w, weather, stations, terrain);
  }
  const terrain = groundData(assets.local, assets.hills, assets.depth, assets.shore, assets);
  const ground = makeGround(terrain, u);
  const buildings = landscape(terrain, u, low);
  const riders = lineUp(u, readPeople(assets.people), terrain, buildings.clear);
  // A cut changes only the phase of the illustrative set. The observation
  // time, weather, tide and wave period selected in the forecast stay put.
  function shot(name, replay = true, at = lastTime) {
    options.follow = true;
    options.shot = name;
    const beach = shoreShot(name);
    if (replay) {
      riders.seek(current, name, at);
      if (!beach) {
        const cycle = waveCycle(current, at);
        current = { ...current, phaseOffset: shotPhase(current, name, cycle) - at / current.period };
      }
    }
    const zone = riders.location(current);
    const water = !beach || name === 'paddle';
    const side = current.side === 'right' ? 1 : -1;
    const yaw = current.from * DEG - ROT - Math.PI;
    const angles = {
      walk: -zone.yaw - 0.51,
      warm: -zone.yaw + 0.46,
      enter: -zone.yaw - 1.11,
      paddle: yaw + 1.23,
    };
    const distance = {
      walk: 4.48,
      warm: 5.16,
      enter: 4.97,
      paddle: 3.98,
      rise: 4.54,
      ride: 4.72,
      fall: 5.56,
      jump: 5.68,
    };
    const ratio = Math.max(1, controls.height / controls.width);
    // On small displays leave room above the head for the date bar,
    // including the hands at the highest point of a shoulder circle.
    const top = (events.topEdge() + 13) / controls.height;
    framing = clamp(top - 0.252, 0, 0.084);
    const clearance = Math.max(0.125, 0.5 - top + framing);
    const reach = name === 'warm' ? 1.15 : name === 'jump' ? 1.074 : water ? 0.891 : 0.944;
    const fit = reach / (2 * Math.tan(camera.fov * 0.5 * DEG) * clearance);
    controls.jump({
      x: current.x,
      z: current.z,
      range: Math.max(distance[name], ratio * (name === 'jump' ? 3.68 : water ? 3.34 : 2.99), fit),
      pitch: (water ? 18 : 11) * DEG,
      yaw: angles[name] ?? yaw - side * 3.017,
    });
  }
  function preset(name, w) {
    const target = controls.preset(name, w, terrain);
    if (name === 'beach' && w.surfers && options.surfers && daylit) {
      const area = riders.location(w);
      target.x = area.x;
      target.z = area.z - 2;
      target.range = controls.width < 720 ? 53 : 36;
    }
    return target;
  }
  let country;
  base.add(ground.root, buildings.root);
  const skyMesh = sky(u);
  scene.add(skyMesh, sea.mesh, riders.root, buildings.traffic);
  renderer.autoClear = false;
  const target = new T.Vector3(),
    vecNdc = new T.Vector3();
  const focus = new T.Vector3();
  function release() {
    if (!options.follow) return;
    options.follow = false;
    options.shot = '';
    // Hand the rider's current position to manual controls without snapping
    // back to the original location of the break.
    for (const v of [controls.view, controls.target]) {
      v.x = focus.x;
      v.z = focus.z;
    }
  }
  let width = 1,
    height = 1,
    fullRatio = 1;

  function resize(w, h) {
    cache.refresh();
    width = controls.width = w;
    height = controls.height = h;
    camera.aspect = width / height;
    const ratio = software
      ? Math.min(Math.max(1, devicePixelRatio), Math.sqrt(1350000 / w / h))
      : Math.min(low ? 1.7 : 2, devicePixelRatio, Math.sqrt(3600000 / w / h));
    fullRatio = ratio;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    u.px.value = (ratio * height) / (2 * Math.tan(43 * 0.5 * DEG));
  }
  let daylit = true,
    lighting;
  function sunlight(s, weather) {
    lighting = [s, weather];
    daylit = s.visible;
    cache.refresh();
    u.cloud.value = (weather.cloud ?? 25) / 100;
    const h = s.altitude * DEG,
      a = s.azimuth * DEG - ROT;
    u.sun.value.set(Math.sin(a) * Math.cos(h), Math.sin(h), -Math.cos(a) * Math.cos(h));
    u.day.value = s.daylight;
    u.warm.value = s.warm;
    const day = s.daylight,
      w = s.warm;
    u.skyLow.value
      .set(0.8, 0.937, 1)
      .lerp(vec(0.067, 0.135, 0.252), 1 - day)
      .lerp(vec(1, 0.616, 0.352), w * 0.89);
    u.sunlight.value
      .set(1.05, 1.028, 0.98)
      .lerp(vec(0.11, 0.235, 0.39), 1 - day)
      .lerp(vec(1.04, 0.611, 0.349), w * 0.81);
    u.fogTint.value.copy(u.skyLow.value).lerp(vec(0.874, 0.914, 0.92), 0.48 * day);
    base.background.setRGB(u.fogTint.value.x, u.fogTint.value.y, u.fogTint.value.z);
  }
  function project(x, z, y = 0) {
    vecNdc.set(x, y, z).project(camera);
    return {
      x: (vecNdc.x + 1) * 0.5 * width,
      y: (1 - vecNdc.y) * 0.5 * height,
      visible: vecNdc.z >= -1 && vecNdc.z <= 1,
    };
  }
  let fence = null;
  function busy() {
    if (!fence) return false;
    if (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) return true;
    gl.deleteSync(fence);
    fence = null;
    return false;
  }
  function draw(now, t, playing = false) {
    const moving = controls.step(now);
    const economy = software && playing && !!options.shot;
    const v = controls.view,
      d = v.range;
    if (software) {
      const ratio = moving
        ? Math.min(0.6, Math.sqrt(198000 / width / height))
        : economy
          ? Math.min(fullRatio, Math.sqrt(265000 / width / height))
          : fullRatio;
      if (Math.abs(renderer.getPixelRatio() - ratio) > 0.001) renderer.setPixelRatio(ratio);
    }
    const national = islandScale(v, controls.width / controls.height);
    u.island.value = Number(national);
    if (national && !country) {
      country = nationalMap(assets, u);
      scene.add(country);
    }
    if (country) country.visible = national;
    ground.root.visible = sea.mesh.visible = buildings.root.visible = !national;
    lastTime = t;
    u.time.value = t;
    u.cycles.value = waveCycle(current, t);
    u.range.value = d;
    u.spotDetail.value = 1 - smooth(135, 365, d);
    const cs = Math.cos(v.yaw),
      sn = Math.sin(v.yaw);
    const tracking = riders.update(current, t, v, options.surfers && daylit && !national, options, economy);
    const close = 1 - smooth(36, 136, d);
    const follow = options.follow && riders.root.visible && close > 0;
    const horiz = d * Math.cos(v.pitch);
    const pan =
      options.panel && (width > 800 || (width >= 540 && height <= 620))
        ? (Math.min(177, width * 0.2) * d * 0.786) / height
        : 0;
    function frame(offset) {
      target.set(v.x, 0, v.z);
      if (follow) target.addScaledVector(offset, close);
      focus.copy(target);
      target.x += cs * pan * close;
      target.z += sn * pan * close;
      if (!national && !follow && d < 160) target.y = Math.max(target.y, terrain.height(v.x, v.z) + 0.48);
      camera.position.set(target.x - sn * horiz, target.y + d * Math.sin(v.pitch), target.z + cs * horiz);
      if (!national && d < 200) {
        const y = terrain.height(camera.position.x, camera.position.z);
        camera.position.y = Math.max(camera.position.y, y + 1.54, current.height * 0.88 + 0.47);
      }
      camera.near = clamp(d * 0.003, 0.025, 900);
      camera.far = Math.max(8500, d * 12);
      camera.lookAt(target);
      // Lower the optical centre on short screens, keeping the whole
      // motion between the forecast rail and camera controls.
      if (options.shot && framing) camera.setViewOffset(width, height, 0, -height * framing, width, height);
      else if (camera.view?.enabled) camera.clearViewOffset();
      else camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      const local = follow ? { ...v, x: focus.x, z: focus.z } : v;
      buildings.update(camera, local, t, !!(moving && software), economy);
      if (national) buildings.traffic.visible = false;
      ground.update(local);
      sea.detail(v, software && moving, economy);
      skyMesh.renderOrder = economy ? 5 : -50;
      if (moving && software) u.shadowGain.value = 0;
      else if (!national) sunMap.update(buildings.staticRoot, local, moving);
      renderer.clear();
      if (!national) cache.render(!moving && (!follow || options.shot === 'warm'));
      renderer.render(scene, camera);
    }
    const fade = tracking.fade;
    const cut = follow && fade > 0.001 && fade < 0.999 && d < 52 && !moving;
    if (cut) {
      riders.waterMarks(false);
      blend.capture();
      frame(tracking.eye);
      renderer.setRenderTarget(null);
    }
    const second = fade >= 0.5 || cut;
    riders.waterMarks(second);
    frame(second ? tracking.next : tracking.eye);
    if (cut) blend.overlay(camera, 1 - fade);
    if (software) {
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
    }
    return moving;
  }
  // Render the actual geometry, straight down and at a fixed daylight
  // setting. Only the comparison canvas changes, never the active camera.
  function overhead(canvas, frame) {
    const { x, z, width, height } = frame;
    const w = canvas.width,
      h = canvas.height;
    const d = height / 0.788;
    const v = { x, z, range: d, pitch: Math.PI / 2, yaw: 0 };
    const camera = new T.OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, 1, d + 500);
    camera.position.set(x, d, z);
    camera.rotation.x = -Math.PI / 2;
    camera.updateMatrixWorld();
    const target = new T.WebGLRenderTarget(w, h);
    const previous = lighting;
    const saved = [u.island, u.range, u.spotDetail, u.showReef].map(u => u.value);
    try {
      sunlight({ ...solarPosition(Date.UTC(2026, 10, 30, 5, 17)), visible: true }, { cloud: 12 });
      u.range.value = d;
      u.island.value = u.spotDetail.value = u.showReef.value = 0;
      buildings.root.visible = ground.root.visible = sea.mesh.visible = true;
      buildings.update(camera, v, lastTime);
      ground.update(v);
      sea.detail(v, false);
      sunMap.update(buildings.staticRoot, v, false);
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(base, camera);
      renderer.render(sea.mesh, camera);
      const pixels = new Uint8Array(w * h * 4);
      renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
      const ctx = canvas.getContext('2d');
      const image = ctx.createImageData(w, h);
      for (let j = 0; j < h; j++) {
        image.data.set(pixels.subarray(j * w * 4, (j + 1) * w * 4), (h - 1 - j) * w * 4);
      }
      ctx.putImageData(image, 0, 0);
    } finally {
      renderer.setRenderTarget(null);
      target.dispose();
      [u.island.value, u.range.value, u.spotDetail.value, u.showReef.value] = saved;
      sunlight(...previous);
    }
  }
  return {
    overhead,
    busy,
    terrain,
    resize,
    draw,
    sunlight,
    controls,
    project,
    shot,
    preset,
    release,
    uniforms: u,
    setWaves,
    options,
    sea,
    renderer,
    scene,
    camera,
    software,
  };
}
