import { DEG, ROT, clamp, mix, smooth } from '../geo.js';

export const HOME = { x: -2175, z: 275, range: 1550, pitch: 54 * DEG, yaw: -20 * DEG };
export const ISLAND = { x: -39600, z: -205000, range: 624000, pitch: 80 * DEG, yaw: -ROT };
const angleDelta = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export class Viewport {
  constructor(el, events) {
    this.el = el;
    this.events = events;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.pointers = new Map();
    this.target = this.home();
    this.view = { ...this.target };
    this.handControlled = false;
    this.bind();
  }
  home() {
    const aspect = this.width / this.height;
    return {
      ...HOME,
      range: clamp(2750 / aspect, 1290, 2620),
      ...(aspect < 1.01 ? { x: -2490, z: 346, pitch: 53 * DEG, yaw: -27 * DEG } : {}),
    };
  }
  island() {
    const margins = Math.min(this.height * 0.55, this.width <= 800 ? 355 : 295);
    const fit = (558000 * this.height) / (this.height - margins);
    return { ...ISLAND, range: Math.max(fit, (408000 * this.height) / this.width) };
  }
  fly(target, ms = 1200) {
    this.handControlled = false;
    this.flight = {
      start: performance.now(),
      from: { ...this.view },
      ms: matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : ms,
    };
    this.target = { ...target };
    this.events.redraw();
  }
  preset(mode, spot, terrain) {
    if (mode === 'map') {
      const home = this.home();
      // Keep a selected break in view, even at the Midigama end of the map.
      if (
        spot &&
        spot.id !== 'south-beach' &&
        Math.abs(spot.x - home.x) > (home.range * 0.31 * this.width) / this.height
      ) {
        home.x = spot.x;
        home.z = terrain.coast(spot.x) + 105;
      }
      return home;
    }
    if (mode === 'island') return this.island();
    const narrow = this.width / this.height < 0.94;
    const x = spot.x;
    const c = terrain.coast(x),
      road = terrain.road(x);
    const rot = -Math.atan((terrain.coast(x + 15) - terrain.coast(x - 15)) / 30);
    const roadRot = -Math.atan((terrain.road(x + 13) - terrain.road(x - 13)) / 26);
    const theta = clamp(rot, -0.52, 0.52);
    switch (mode) {
      case 'coast':
        return { x, z: c + 14, range: narrow ? 264 : 210, pitch: 54 * DEG, yaw: 31 * DEG - theta * 0.55 };
      case 'beach':
        return { x: x + 2, z: c + 8, range: narrow ? 123 : 94, pitch: 23 * DEG, yaw: 47 * DEG - theta * 0.48 };
      case 'road':
        return { x: x + 1, z: road + 5, range: narrow ? 89 : 68, pitch: 31 * DEG, yaw: -123 * DEG - roadRot };
      case 'surf':
        return {
          x,
          z: c + Math.max(21, (spot.z - c) * 0.55),
          range: narrow ? 67 : 55,
          pitch: 11 * DEG,
          yaw: 76 * DEG - theta * 0.35,
        };
      default:
        return {
          x,
          z: spot.z,
          range: narrow ? 20 : 16,
          pitch: 11 * DEG,
          yaw: (spot.side === 'right' ? -1 : 1) * 105 * DEG,
        };
    }
  }
  jump(target) {
    this.flight = null;
    this.handControlled = false;
    this.view = { ...target };
    this.target = { ...target };
    this.events.redraw();
  }
  interrupt() {
    if (this.flight) {
      this.target = { ...this.view };
      this.flight = null;
    }
    this.handControlled = true;
    this.events.manual?.();
    this.events.redraw();
  }
  step(now) {
    const v = this.view,
      t = this.target;
    if (this.flight) {
      const { start, ms, from: f } = this.flight;
      const progress = clamp((now - start) / ms);
      const k = ease(progress);
      const factor = f.range > t.range ? 1 - (1 - k) ** 2 : k * k;
      const range = mix(Math.log(f.range), Math.log(t.range), k);
      Object.assign(v, {
        x: mix(f.x, t.x, factor),
        z: mix(f.z, t.z, factor),
        range: Math.exp(range),
        yaw: f.yaw + angleDelta(f.yaw, t.yaw) * k,
        pitch: mix(f.pitch, t.pitch, k),
      });
      if (progress >= 1) this.flight = null;
      this.lastStep = now;
      return true;
    }
    const elapsed = now - (this.lastStep ?? now - 16);
    this.lastStep = now;
    const amount = clamp(1 - Math.exp(-elapsed * 0.0205), 0.09, 1);
    for (const key of ['range', 'x', 'z', 'pitch', 'yaw']) {
      const diff = key === 'yaw' ? angleDelta(v[key], t[key]) : t[key] - v[key];
      v[key] += Math.abs(diff) < 1e-5 ? diff : diff * amount;
    }
    return (
      Math.abs(v.range - t.range) +
        Math.abs(v.pitch - t.pitch) +
        Math.abs(angleDelta(v.yaw, t.yaw)) +
        Math.abs(v.x - t.x) +
        Math.abs(v.z - t.z) >
      0.0001
    );
  }
  zoom(mult, px = this.width * 0.5, py = this.height * 0.5) {
    this.interrupt();
    const old = this.target.range;
    const t = this.target;
    const min = this.events.minRange?.(t) ?? 8;
    const next = clamp(old * mult, min, Math.max(900000, this.island().range * 1.14));
    const k = 1 - next / Math.max(1, old);
    if (old > 150) this.pan((this.width / 2 - px) * k, (this.height / 2 - py) * k);
    t.range = next;
    const close = smooth(14, 330, next);
    t.pitch = t.pitch > 1.45 ? t.pitch : (17 + 32 * close + 30 * smooth(2300, 25000, next)) * DEG;
    this.events.constrain?.(t);
    this.events.zoom(next);
  }
  pan(dx, dy) {
    const t = this.target;
    const units = (t.range * 0.79) / this.height;
    const forward = dy / Math.max(0.22, Math.sin(t.pitch));
    t.x += units * (-dx * Math.cos(t.yaw) + forward * Math.sin(t.yaw));
    t.z += units * (-dx * Math.sin(t.yaw) - forward * Math.cos(t.yaw));
    this.events.constrain?.(t);
  }
  bind() {
    const el = this.el;
    el.addEventListener('contextmenu', e => e.preventDefault());
    el.addEventListener(
      'wheel',
      e => {
        e.preventDefault();
        const p = el.getBoundingClientRect();
        this.zoom(
          Math.exp(clamp(e.deltaY * (e.deltaMode ? 0.052 : 0.00165), -1.6, 1.6)),
          e.clientX - p.left,
          e.clientY - p.top
        );
      },
      { passive: false }
    );
    el.addEventListener('dblclick', e => {
      const p = el.getBoundingClientRect();
      this.zoom(0.46, e.clientX - p.left, e.clientY - p.top);
    });
    el.addEventListener('pointerdown', e => {
      el.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, [e.clientX, e.clientY]);
      this.drag = { moved: false, rotate: e.button === 2 || e.shiftKey || e.ctrlKey };
      el.classList.add('dragging');
    });
    el.addEventListener('pointermove', e => {
      const old = this.pointers.get(e.pointerId);
      if (!old) return;
      const x = e.clientX,
        y = e.clientY,
        dx = x - old[0],
        dy = y - old[1];
      if (!this.drag.moved && Math.abs(dx) + Math.abs(dy) < 2) return;
      this.drag.moved = true;
      this.interrupt();
      if (this.pointers.size === 2) {
        const [ax, ay] = Array.from(this.pointers.values()).find(p => p !== old);
        const ratio = Math.hypot(ax - old[0], ay - old[1]) / Math.max(5, Math.hypot(ax - x, ay - y));
        this.zoom(clamp(ratio, 0.74, 1.26));
        this.target.yaw += angleDelta(Math.atan2(ay - old[1], ax - old[0]), Math.atan2(ay - y, ax - x));
        this.pan(dx * 0.5, dy * 0.5);
      } else if (this.drag.rotate) {
        this.target.yaw -= dx * 0.006;
        this.target.pitch = clamp(this.target.pitch + dy * 0.004, 0.125, 1.564);
      } else this.pan(dx, dy);
      this.pointers.set(e.pointerId, [x, y]);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
      el.addEventListener(type, e => {
        this.pointers.delete(e.pointerId);
        if (!this.pointers.size) el.classList.remove('dragging');
      });
  }
}
