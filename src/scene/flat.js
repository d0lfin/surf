import { Viewport, islandScale } from './camera.js';
import { project as toMap, clamp, smooth } from '../geo.js';
import { planLayers } from './plan.js';
import { groundData } from './ground.js';
import { preservePhase, waveCycle } from './ocean.js';
import { drawProfile } from './profile.js';

// Interpolate depth isolines once from the same shelf grid as the GPU. They
// must stay in place as the waves move. Source depths are in decimetres.
function contours(grid) {
  const path = new Path2D();
  for (let row = 0; row < 256; row++)
    for (let col = 0; col < 448; col++) {
      const i = row * 449 + col;
      const a = grid[i],
        b = grid[i + 1],
        c = grid[i + 450],
        d = grid[i + 449];
      const lo = Math.min(a, b, c, d),
        hi = Math.max(a, b, c, d);
      if (hi === lo || lo > 195 || hi < 15) continue;
      const x = col * 32 - 6144,
        z = row * 32 - 4608;
      for (let depth = 15; depth <= 195; depth += 30) {
        if (depth < lo || depth >= hi) continue;
        let odd = false;
        function point(dx, dz) {
          if (odd) path.lineTo(x + 32 * dx, z + 32 * dz);
          else path.moveTo(x + 32 * dx, z + 32 * dz);
          odd = !odd;
        }
        if (a > depth !== b > depth) point((depth - a) / (b - a), 0);
        if (b > depth !== c > depth) point(1, (depth - b) / (c - b));
        if (c > depth !== d > depth) point((depth - d) / (c - d), 1);
        if (d > depth !== a > depth) point(0, (depth - a) / (d - a));
      }
    }
  return path;
}

// Interactive plan and section for browsers without WebGL 2. This reads the
// very same geometry, station and weather as the perspective renderer.
export function flatWorld(canvas, assets, events) {
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) throw Error('Для просмотра карты нужен браузер с Canvas 2D или WebGL 2');
  const terrain = groundData(assets.local, assets.hills, assets.depth, assets.shore, assets);
  const controls = new Viewport(canvas, events);
  const options = { panel: false, follow: true, surfers: true };
  const uniforms = { island: { value: 0 }, showReef: { value: 0 } };
  const local = planLayers(terrain);
  const backdrop = document.createElement('canvas');
  const cache = backdrop.getContext('2d', { alpha: false, willReadFrequently: true });
  let cached = '';
  const islandPath = new Path2D();
  function line(path, data, start = 0) {
    for (let i = start; i < data.length; i += 2) {
      if (i === start) path.moveTo(data[i], data[i + 1]);
      else path.lineTo(data[i], data[i + 1]);
    }
  }
  for (const p of assets.island.rings) {
    const points = [];
    for (let i = 0; i < p.length; i += 2) {
      const xy = toMap(p[i] / assets.island.scale, p[i + 1] / assets.island.scale);
      points.push(xy.x, xy.z);
    }
    line(islandPath, points);
  }
  let isobaths,
    lastTime = 0;
  let w, h, pixel, scale, c, s, current, light;
  function setWaves(wave) {
    current = preservePhase(current, wave, lastTime);
  }
  function sunlight(sun) {
    light = sun;
  }
  function resize(width, height) {
    w = controls.width = width;
    h = controls.height = height;
    pixel = Math.min(2, window.devicePixelRatio);
    canvas.width = w * pixel;
    canvas.height = h * pixel;
    backdrop.width = canvas.width;
    backdrop.height = canvas.height;
    cached = '';
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
  }
  function project(x, z) {
    const v = controls.view;
    return {
      x: w / 2 + scale * ((x - v.x) * c + (z - v.z) * s),
      y: h / 2 + scale * ((z - v.z) * c - (x - v.x) * s),
      visible: true,
    };
  }
  function stroke(path, col, weight) {
    ctx.strokeStyle = col;
    ctx.lineWidth = weight;
    ctx.stroke(path);
  }
  function waveLines(t) {
    const { view: v } = controls;
    const cycle = waveCycle(current, t);
    const length = clamp(current.length || 32, 13, 75);
    for (let i = 0; i < 9; i++) {
      const d = (i + 1 - (cycle - Math.floor(cycle))) * length;
      const path = new Path2D();
      const left = Math.round(v.x - v.range * 1.6 - 60);
      for (let x = left; x < v.x + v.range * 1.6 + 60; x += clamp(v.range / 230, 0.52, 14)) {
        if (x < -5000 || x > 6000) continue;
        const z =
          terrain.wavefront(x) + d + Math.sin(0.072 * x + 0.23 * t) * 2.21 + Math.cos(0.028 * x) * 4;
        if (x === left) path.moveTo(x, z);
        else path.lineTo(x, z);
      }
      stroke(
        path,
        'rgba(226,255,255,' + 0.87 * Math.exp(-d / 115) * clamp(current.height) + ')',
        clamp(current.height * 2, 1.3, 4)
      );
    }
  }
  function align(v) {
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(scale, scale);
    ctx.rotate(-v.yaw);
    ctx.translate(-v.x, -v.z);
  }
  function staticPlan(v, national) {
    ctx.fillStyle = '#0c4060';
    ctx.fillRect(0, 0, w, h);
    align(v);
    if (national) {
      for (const [width, col] of [
        [660, '#105878'],
        [412, '#126e8b'],
        [222, '#168f9c'],
        [115, '#26a7ab'],
        [54, '#77cdb9'],
      ])
        stroke(islandPath, col, width * 58);
      stroke(islandPath, '#f1d89b', 2170);
      ctx.fillStyle = '#84ad5d';
      ctx.fill(islandPath, 'evenodd');
    } else {
      local.ocean(ctx);
      if (uniforms.showReef.value) {
        isobaths ??= contours(terrain.depth);
        stroke(isobaths, '#b0fbdcbf', 1.25 / scale);
      }
      local.draw(ctx, v, Math.hypot(w, h) / (2 * scale) + 10);
    }
    ctx.restore();
  }
  function draw(ms, t) {
    const moving = controls.step(ms);
    const v = controls.view;
    const national = islandScale(v, controls.width / controls.height);
    uniforms.island.value = Number(national);
    scale = h / (v.range * 0.788);
    c = Math.cos(v.yaw);
    s = Math.sin(v.yaw);
    ctx.setTransform(pixel, 0, 0, pixel, 0, 0);
    ctx.lineCap = ctx.lineJoin = 'round';
    lastTime = t;
    const section = !national && v.range < 42 && options.follow;
    if (section) drawProfile(ctx, w, h, current, light, t, options);
    else {
      const key = [national, v.x, v.z, v.yaw, v.range, uniforms.showReef.value].join('/');
      if (key === cached) {
        ctx.drawImage(backdrop, 0, 0, w, h);
      } else {
        staticPlan(v, national);
        if (!moving) {
          cache.drawImage(canvas, 0, 0);
          cached = key;
        }
      }
      if (!national) {
        align(v);
        ctx.clip(local.sea, 'evenodd');
        waveLines(t);
        ctx.restore();
      }
    }
    // The section has its own sunrise/sunset palette. Only darken it after
    // the solar disc disappears, otherwise the horizon is tinted twice.
    const darkness = section
      ? 0.86 * (1 - smooth(-10, -0.83, light.altitude))
      : 0.73 * (1 - light.daylight);
    ctx.fillStyle = 'rgba(2,18,45,' + darkness + ')';
    ctx.fillRect(0, 0, w, h);
    if (!section && light.warm > 0) {
      ctx.fillStyle = 'rgba(254,131,50,' + 0.215 * light.warm + ')';
      ctx.fillRect(0, 0, w, h);
    }
    return moving;
  }
  function overhead(canvas, { x, z, width, height }) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.save();
    ctx.fillStyle = '#125672';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.scale(canvas.width / width, canvas.height / height);
    ctx.translate(-x, -z);
    ctx.lineJoin = ctx.lineCap = 'round';
    local.ocean(ctx);
    local.draw(ctx, { x, z, range: height }, Math.hypot(width, height) / 2 + 10);
    ctx.restore();
  }
  return {
    flat: true,
    overhead,
    resize,
    terrain,
    controls,
    options,
    draw,
    project,
    uniforms,
    setWaves,
    sunlight,
  };
}
