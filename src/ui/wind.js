import { DEG, ROT, clamp, wrap } from '../geo.js';
import { CALM_WIND } from '../forecast.js';
import { $, bearing, units } from './format.js';

// Only one regional wind vector is available. The trails show where air
// travels. Their screen length is schematic, not a local field over the island.
export function windLayer(world) {
  const canvas = $('wind-map');
  const label = $('wind-key');
  const ctx = canvas.getContext('2d');
  const samples = Array.from({ length: 540 }, (_, i) => [
    (i * 0.7548776662) % 1,
    (i * 0.56984029099) % 1,
    (i * 0.311778935) % 1,
    (i * 0.77271947) % 1,
  ]);
  let prev = '';
  function draw(weather, t) {
    const { view, width, height } = world.controls;
    const show =
      $('show-wind').checked && !world.uniforms.island.value && view.range > 120 && view.pitch > 0.3;
    if (!show) {
      if (!canvas.hidden) {
        canvas.hidden = label.hidden = true;
        prev = '';
      }
      return;
    }
    const speed = weather.wind,
      from = weather.windFrom;
    const desc = !Number.isFinite(speed)
      ? 'Нет данных ветра'
      : speed < CALM_WIND
        ? 'Штиль'
        : !Number.isFinite(from)
          ? 'Ветер · нет направления'
          : 'Ветер ' + units(speed, 'м/с') + ' с ' + bearing(from);
    if (prev !== desc) {
      label.querySelector('span').textContent = desc;
      prev = desc;
    }
    canvas.hidden = label.hidden = false;
    const pixel = Math.min(devicePixelRatio, 1.5);
    if (canvas.width !== Math.round(width * pixel) || canvas.height !== Math.round(height * pixel)) {
      canvas.width = Math.round(width * pixel);
      canvas.height = Math.round(height * pixel);
    }
    ctx.setTransform(pixel, 0, 0, pixel, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!Number.isFinite(from) || speed < CALM_WIND) return;
    const a = from * DEG - ROT - view.yaw;
    const dx = -Math.sin(a),
      dy = Math.cos(a) * Math.sin(view.pitch);
    const count = Math.min(samples.length, Math.round((width * height) / 3900));
    const rate = clamp(speed, 0, 16);
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.strokeStyle = '#e2f9ff';
    for (let i = 0; i < count; i++) {
      const [x, y, z, j] = samples[i];
      const life = wrap(t * 0.39 + z, 1),
        len = 10 + rate * 1.17 + j * 7;
      const offset = (life - 0.5) * (69 + rate * 23);
      const px = x * (width + 132) - 66 + dx * offset,
        py = y * (height + 132) - 66 + dy * offset;
      ctx.globalAlpha = Math.sin(life * Math.PI) * 0.74;
      ctx.lineWidth = j * 0.75 + 1.02;
      ctx.beginPath();
      ctx.moveTo(px - len * dx, py - len * dy);
      ctx.lineTo(px, py);
      ctx.lineTo(px - dx * 4.5 + dy * 3.1, py - dy * 4.5 - dx * 3.1);
      ctx.moveTo(px, py);
      ctx.lineTo(px - dx * 4.5 - dy * 3.1, py - dy * 4.5 + dx * 3.1);
      ctx.stroke();
    }
  }
  return { draw };
}
