import { Viewport, islandScale } from './camera.js';
import { project as toMap, DEG, clamp } from '../geo.js';
import { groundData } from './ground.js';
import { RIDER_HEIGHT } from '../break.js';

// Interactive plan and section for browsers without WebGL 2. This reads the
// very same geometry, station and weather as the perspective renderer.
export function flatWorld(canvas, assets, events) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw Error('Для просмотра карты нужен браузер с Canvas 2D или WebGL 2');
  const terrain = groundData(assets.local, assets.hills, assets.depth, assets.shore);
  const controls = new Viewport(canvas, events);
  const options = { panel: false, follow: true, surfers: true };
  const uniforms = { island: { value: 0 }, showReef: { value: 0 } };
  const landPath = new Path2D(),
    islandPath = new Path2D(),
    roads = new Path2D(),
    localRoad = new Path2D();
  const shores = new Path2D(),
    rail = new Path2D();
  function line(path, data, start = 0) {
    for (let i = start; i < data.length; i += 2) {
      if (i === start) path.moveTo(data[i], data[i + 1]);
      else path.lineTo(data[i], data[i + 1]);
    }
  }
  for (const p of assets.local.land) line(landPath, p);
  for (const p of assets.local.water) line(landPath, p);
  for (const p of assets.local.rail) line(rail, p, 1);
  for (const p of assets.local.road) line(p[0] === 3 ? roads : localRoad, p, 1);
  for (const p of assets.island.rings) {
    const points = [];
    for (let i = 0; i < p.length; i += 2) {
      const xy = toMap(p[i] / assets.island.scale, p[i + 1] / assets.island.scale);
      points.push(xy.x, xy.z);
    }
    line(islandPath, points);
  }
  for (let x = -4900; x <= 5900; x += 5) {
    const z = terrain.coast(x);
    if (x === -4900) shores.moveTo(x, z);
    else shores.lineTo(x, z);
  }
  let w, h, pixel, scale, c, s, current, light;
  function setWaves(wave) {
    current = wave;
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
    const period = current.period || 9;
    const length = clamp(current.length || 32, 13, 75);
    for (let i = 0; i < 9; i++) {
      const d = (i + 1 - ((t / period) % 1)) * length;
      const path = new Path2D();
      const left = Math.round(v.x - v.range * 1.6 - 60);
      for (let x = left; x < v.x + v.range * 1.6 + 60; x += clamp(v.range / 230, 0.52, 14)) {
        if (x < -5000 || x > 6000) continue;
        const z = terrain.coast(x) + d + Math.sin(0.072 * x + 0.23 * t) * 2.21 + Math.cos(0.028 * x) * 4;
        if (x === left) path.moveTo(x, z);
        else path.lineTo(x, z);
      }
      stroke(
        path,
        'rgba(226,255,255,' + 0.87 * Math.exp(-d / 115) * clamp(current.height) + ')',
        clamp(current.height * 2, 1.3, 4)
      );
      if (uniforms.showReef.value) stroke(path, '#a5e5ad5c', 2);
    }
  }
  function profile(t) {
    const wave = current;
    const panelSpace = options.panel && (w > 800 || (w >= 540 && h <= 620)) ? Math.min(342, w * 0.34) : 0;
    const center = (w - panelSpace) * 0.5,
      j = wave.period > 0 ? t / wave.period : 0;
    const ppu = Math.min(h * 0.147, (w - panelSpace) * 0.14);
    const mid = h * 0.59;
    const sky = ctx.createLinearGradient(0, 0, 0, mid);
    sky.addColorStop(0, light.warm > 0.3 ? '#785a85' : '#54bbe8');
    sky.addColorStop(1, light.warm > 0.3 ? '#ffbf6b' : '#e4faff');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    const sunY = mid - Math.sin(light.altitude * DEG) * 0.48 * h;
    ctx.fillStyle = '#ffed9c';
    ctx.beginPath();
    ctx.arc(0.62 * w, sunY, Math.min(w, h) * 0.049, 0, Math.PI * 2);
    ctx.fill();
    const cx = center + ppu * 0.67 * Math.sin(j * Math.PI * 2);
    const sea = ctx.createLinearGradient(0, mid - ppu * 0.7, 0, h);
    sea.addColorStop(0, '#1ccac1');
    sea.addColorStop(1, '#064c71');
    const crest = x => {
      const u = (x - cx) / ppu;
      const k = u < 0 ? 1.12 : 2.1;
      const peak = 1 / (1 + (u / k) ** 2);
      return mid + wave.height * ppu * (0.39 - peak) + ppu * 0.027 * Math.sin(u * 3 + j * 6.28);
    };
    ctx.fillStyle = '#147999';
    ctx.fillRect(0, mid - ppu * 0.63, w, h);
    ctx.beginPath();
    ctx.moveTo(-1, h);
    for (let x = 0; x < w + 4; x += 2) ctx.lineTo(x, crest(x));
    ctx.lineTo(w, h);
    ctx.fillStyle = sea;
    ctx.fill();
    ctx.beginPath();
    for (let x = cx - ppu * 0.53; x < cx + ppu * 0.88; x += 2) ctx.lineTo(x, crest(x));
    ctx.strokeStyle = 'white';
    ctx.lineWidth = ppu * 0.057;
    ctx.stroke();
    if (options.surfers && wave.surfers && light.visible) {
      const fx = cx - ppu * 0.43,
        fy = crest(fx);
      ctx.save();
      ctx.translate(fx, fy);
      ctx.scale(ppu, ppu);
      ctx.rotate(-0.27);
      ctx.beginPath();
      ctx.ellipse(0, 0, 1.02, 0.051, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd064';
      ctx.fill();
      function line(color, weight, ...p) {
        ctx.strokeStyle = color;
        ctx.lineWidth = weight;
        ctx.beginPath();
        for (const [x, y] of p) ctx.lineTo(x, y);
        ctx.stroke();
      }
      line('#93462d', 0.114, [-0.39, -0.07], [-0.37, -0.43], [0.06, -0.73], [0.32, -0.44], [0.39, -0.06]);
      line('#102e38', 0.21, [-0.18, -0.56], [0.06, -0.71], [0.26, -0.53]);
      line('#aa4a2d', 0.087, [-0.71, -1.34], [-0.13, -1.19], [0.59, -0.84]);
      line('#fc622e', 0.31, [0.06, -0.78], [-0.12, -1.19]);
      ctx.fillStyle = '#894325';
      ctx.beginPath();
      ctx.arc(-0.21, -RIDER_HEIGHT + 0.3, 0.143, 0, 2 * Math.PI);
      ctx.fill();
      ctx.restore();
    }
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
    ctx.fillStyle = '#0c486e';
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(scale, scale);
    ctx.rotate(-v.yaw);
    ctx.translate(-v.x, -v.z);
    const path = national ? islandPath : landPath;
    for (const [width, col] of [
      [660, '#105878'],
      [412, '#126e8b'],
      [222, '#168f9c'],
      [115, '#26a7ab'],
      [54, '#77cdb9'],
    ]) {
      stroke(path, col, width * (national ? 58 : 1));
    }
    if (!national) waveLines(t);
    stroke(path, '#f1d89b', national ? 2170 : 12);
    ctx.fillStyle = '#84ad5d';
    ctx.fill(path, 'evenodd');
    if (!national) {
      stroke(localRoad, '#dbca93', 5);
      stroke(roads, '#676b72', 9);
      stroke(rail, '#615c4c', 3.3);
      if (v.range < 2000) {
        for (const [x, z, a, b, deg] of assets.local.houses) {
          if (Math.hypot(x - v.x, z - v.z) > v.range * 1.62) continue;
          ctx.save();
          ctx.translate(x, z);
          ctx.rotate(deg * DEG);
          ctx.fillStyle = '#cc6a45';
          ctx.fillRect(-a / 2, -b / 2, a, b);
          ctx.restore();
        }
      }
    }
    ctx.restore();
    if (!national && v.range < 42 && options.follow) profile(t);
    ctx.fillStyle = 'rgba(2,18,45,' + 0.73 * (1 - light.daylight) + ')';
    ctx.fillRect(0, 0, w, h);
    if (light.warm > 0) {
      ctx.fillStyle = 'rgba(254,131,50,' + 0.215 * light.warm + ')';
      ctx.fillRect(0, 0, w, h);
    }
    return moving;
  }
  return { resize, terrain, controls, options, draw, project, uniforms, setWaves, sunlight };
}
