import { RIDER_HEIGHT } from '../break.js';
import { clamp, DEG, mix, smooth } from '../geo.js';
import { randomSeed } from './common.js';
import { waveCycle } from './ocean.js';

// The fallback is a cross section, with the same vertical metric scale and
// clock as the perspective view. It runs without a GPU or a WebGL context.
export function drawProfile(ctx, w, h, wave, light, t, options) {
  const panelSpace = options.panel && (w > 800 || (w >= 540 && h <= 620)) ? Math.min(342, w * 0.41) : 0;
  const visible = w - panelSpace;
  const phase = waveCycle(wave, t) * 2 * Math.PI;
  const ppu = Math.min(h * 0.145, visible * 0.155, (h * 0.31) / (RIDER_HEIGHT + 0.62 * wave.height));
  const mid = h * (h < 480 ? 0.651 : 0.598);
  const horizon = mid - h * 0.136;
  const sunX = visible * (0.5 + 0.286 * Math.sin(light.azimuth * DEG));
  const sunY = horizon - Math.sin(light.altitude * DEG) * h * 0.34;
  const sunSize = Math.min(w, h) * 0.041;
  const random = randomSeed(317);
  const fade = (noon, dusk) =>
    'rgb(' + noon.map((v, i) => Math.round(mix(v, dusk[i], light.warm))).join(',') + ')';
  function oval(x, y, rx, ry, col, rotation = 0) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
    ctx.fill();
  }
  function line(color, weight, ...p) {
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.beginPath();
    for (const [x, y] of p) ctx.lineTo(x, y);
    ctx.stroke();
  }
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, fade([52, 158, 218], [105, 106, 171]));
  sky.addColorStop(0.71, fade([156, 219, 247], [241, 154, 106]));
  sky.addColorStop(1, fade([234, 250, 255], [255, 216, 144]));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  if (light.altitude > -4) {
    const glow = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, sunSize * 5);
    glow.addColorStop(0, '#ffec93ee');
    glow.addColorStop(1, '#ffee9400');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, horizon);
    oval(sunX, sunY, sunSize, sunSize, '#fffada');
  }
  for (let i = 0; i < 32; i++) {
    const x = ((random() * (w + 150) + t * 1.1) % (w + 150)) - 75;
    const y = horizon * (0.43 + 0.52 * random());
    oval(x, y, random() * w * 0.085, 0.5 + random() * h * 0.006, '#fff9ef33');
  }
  const far = ctx.createLinearGradient(0, horizon, 0, mid + ppu);
  far.addColorStop(0, fade([91, 181, 198], [187, 128, 103]));
  far.addColorStop(1, fade([19, 107, 150], [58, 76, 108]));
  ctx.fillStyle = far;
  ctx.fillRect(0, horizon, w, h - horizon);
  for (let i = 0; i < 170; i++) {
    const k = random(),
      y = horizon + k * (mid - horizon) * 1.3;
    const x = random() * w + 8 * Math.sin(phase * 0.5 + i);
    oval(x, y, 1 + random() * w * 0.045, 0.2 + random() * k * h * 0.003, '#e0fffd39');
    if (i < 65 && light.visible) {
      const offset = (random() - 0.5) * (sunSize * 1.65 + k * ppu * 1.1);
      const glint = (Math.sin(phase * 1.77 + i) + 1.4) * 0.43;
      oval(sunX + offset, y, 0.5 + glint * sunSize * 0.62, 0.8, '#fff8c590');
    }
  }

  const cx = visible * 0.51 + ppu * 0.53 * Math.sin(phase);
  const face = 1.65 - 0.58 * wave.steep;
  const crest = x => {
    const u = (x - cx) / ppu;
    const peak = (1 - smooth(0, u < 0 ? face : 2.5, Math.abs(u))) ** 2;
    return mid + wave.height * ppu * (0.39 - peak) + ppu * 0.036 * wave.chop * Math.sin(u * 3 + phase);
  };
  const lipY = crest(cx);
  const sea = ctx.createLinearGradient(0, lipY, 0, h);
  sea.addColorStop(0, fade([61, 222, 204], [147, 171, 161]));
  sea.addColorStop(0.26, fade([9, 162, 165], [62, 119, 135]));
  sea.addColorStop(1, fade([6, 68, 107], [22, 52, 84]));
  ctx.beginPath();
  ctx.moveTo(-1, h);
  for (let x = 0; x < w + 4; x += 2) ctx.lineTo(x, crest(x));
  ctx.lineTo(w, h);
  ctx.fillStyle = sea;
  ctx.fill();

  for (let i = 0; i < 18; i++) {
    const yy = (i + 1) * h * 0.024;
    ctx.beginPath();
    for (let x = 0; x < w + 8; x += 7) {
      const flow = ppu * 0.052 * Math.sin(phase + i + 0.043 * x);
      const y = mix(crest(x), mid, clamp(i / 18)) + yy + flow;
      ctx.lineTo(x, y);
    }
    ctx.lineWidth = 1 + 3 * random();
    ctx.strokeStyle = i % 3 ? '#fefffa0f' : '#09456912';
    ctx.stroke();
  }
  if (wave.height > 0.08) {
    const foam = clamp(wave.height / 0.85);
    for (let i = 0; i < 172; i++) {
      const n = random();
      const x = cx + ppu * (n * 1.76 - 0.5 + 0.06 * Math.sin(phase + i));
      const size = (0.008 + 0.078 * random()) * foam;
      const y = crest(x) + ppu * n * (0.24 * random() - 0.045);
      oval(x, y, size * ppu, size * ppu * 0.63, n < 0.7 ? '#f5fffbe6' : '#f5fffb60');
    }
  }
  if (!(options.surfers && wave.surfers && light.visible)) return;

  // A rider facing the open shoulder. Body joints are specified in metres.
  const fx = cx - ppu * 0.47;
  const fy = crest(fx);
  const lean = 0.075 * Math.sin(phase);
  for (let i = 0; i < 72; i++) {
    const f = (t * 1.88 + random()) % 1;
    const x = fx + ppu * (0.7 + f * random());
    const y = fy - ppu * (0.2 + 0.9 * random()) * f * (1.55 - f);
    const r = ppu * (0.005 + 0.018 * random());
    oval(x, y, r, r, '#efffffac');
  }
  ctx.save();
  ctx.translate(fx, fy);
  ctx.scale(ppu, ppu);
  ctx.rotate(-0.25 - 0.035 * wave.steep);
  oval(0, 0.043, 1.02, 0.053, '#a86822');
  oval(0, 0, 1.02, 0.051, '#ffd366');
  line('#ffeab2', 0.016, [-0.79, -0.01], [0.8, -0.01]);
  line('#914227', 0.114, [-0.39, -0.07], [-0.4, -0.42], [0.06, -0.73], [0.32, -0.44], [0.39, -0.06]);
  line('#102e38', 0.215, [-0.21, -0.55], [0.06, -0.71], [0.26, -0.53]);
  line(
    '#a54529',
    0.089,
    [-0.75, -1.23 + lean],
    [-0.52, -1.12],
    [-0.13, -1.19],
    [0.31, -1.06],
    [0.57, -0.84 + lean]
  );
  line('#fc622e', 0.31, [0.06, -0.79], [-0.12 + lean, -1.19]);
  oval(-0.21 + lean, -RIDER_HEIGHT + 0.3, 0.136, 0.16, '#a94d29');
  oval(-0.19 + lean, -RIDER_HEIGHT + 0.225, 0.159, 0.109, '#392820', 0.2);
  ctx.restore();
}
