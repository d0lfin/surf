import { DEG, ROT, clamp, mix, smooth } from '../geo.js';

export const HOME = { x: -2175, z: 275, range: 1550, pitch: 54 * DEG, yaw: -20 * DEG };
export const ISLAND = { x: -39600, z: -205000, range: 624000, pitch: 80 * DEG, yaw: -ROT };
const angleDelta = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export function outsideCoast(v) {
  return v.x < -4750 || v.x > 6200 || v.z > 2200 || v.z < -2600;
}

// At an oblique angle the far corners leave the detailed grid before the
// camera centre does. Pick a continuous island surface ahead of that edge.
export function islandScale(v, aspect) {
  if (outsideCoast(v) || v.range > 7000) return true;
  if (v.range < 1250) return false;
  const pitch = Math.max(45 * DEG, v.pitch);
  const c = Math.cos(v.yaw),
    s = Math.sin(v.yaw);
  const focal = Math.tan(43 * 0.5 * DEG);
  for (const a of [-focal, focal]) {
    const distance = v.range / (Math.sin(pitch) - a * Math.cos(pitch));
    const forward = a * distance;
    const span = distance * focal * aspect * Math.sin(pitch);
    for (const side of [-span, span]) {
      const x = v.x + side * c + forward * s;
      const z = v.z + side * s - forward * c;
      if (x < -6144 || x > 8192 || z < -4608 || z > 3584) return true;
    }
  }
  return false;
}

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
      ...(this.height <= 480 && aspect >= 1.3
        ? { x: this.width < 650 ? -2580 : -2350, z: this.width < 650 ? 232 : 176, yaw: -17 * DEG }
        : {}),
      ...(aspect < 1.01 ? { x: -2490, z: 346, pitch: 53 * DEG, yaw: -27 * DEG } : {}),
    };
  }
  island() {
    const shortScreen = this.height <= 620 && this.width >= 540;
    const margins = Math.min(this.height * 0.68, shortScreen ? 211 : this.width <= 800 ? 360 : 295);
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
      // Pan the default view, not the marker. Manual exploration is untouched.
      const top = this.events?.topEdge?.();
      if (top && spot) {
        const { width, height } = this;
        const row = width <= 800 && height <= 705 && (width < 540 || height > 620);
        const y = Math.min(height * 0.63, top + (row ? 76 : 30));
        const fraction = (y / height - 0.5) * 0.788; // 2 tan(43° / 2)
        const cos = Math.cos(home.yaw),
          sin = Math.sin(home.yaw);
        const dx = spot.x - home.x,
          dz = spot.z - home.z;
        const across = dx * cos + dz * sin;
        const along = dz * cos - dx * sin;
        // Keep the pin below the rail in both perspective and plan views.
        const depth = Math.sin(home.pitch) + fraction * Math.cos(home.pitch);
        const limit = home.range * Math.max(fraction, fraction / depth);
        const move = Math.min(0, along - limit);
        const near = home.range - Math.max(0, along - move) * Math.cos(home.pitch);
        const side = (Math.max(0, width / 2 - 68) * 0.788 * near) / height;
        const adjust = across - clamp(across, -side, side);
        home.x += adjust * cos - move * sin;
        home.z += adjust * sin + move * cos;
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
    // Break coordinates are offshore. Frame the landforms that identify
    // these bays without moving any break, buoy, rider or weather sample.
    const frame = (x, z, range, pitch, yaw) => ({
      x,
      z,
      range: range * (narrow ? 1.36 : 1),
      pitch: pitch * DEG,
      yaw: yaw * DEG,
    });
    if (mode === 'coast') {
      if (spot.id === 'south-beach') return frame(-3002, 164, 410, 47, -22);
      if (spot.id === 'devil') return frame(2242, 272, 596, 52, -21);
      if (spot.id === 'cove') return frame(1108, 205, 316, 52, 16);
      if (spot.id === 'chickens') return frame(1255, 227, 342, 48, -32);
    }
    if (mode === 'beach') {
      if (spot.id === 'south-beach') return frame(-2934, 164, 119, 21, -48);
      if (spot.id === 'devil') return frame(2281, 352, 166, 25, -24);
      if (spot.id === 'cove') return frame(1081, 233, 142, 25, 50);
    }
    if (mode === 'road' && spot.id === 'south-beach') return frame(-3034, 106, 92, 24, -116);
    if (mode === 'road' && spot.id === 'rock') return frame(-1608, 111, 116, 32, -122);
    if (mode === 'road' && spot.id === 'lazy-left') return frame(3334, -337, 88, 30, -111);
    switch (mode) {
      case 'coast':
        return { x, z: c + 14, range: narrow ? 264 : 210, pitch: 54 * DEG, yaw: 31 * DEG - theta * 0.55 };
      case 'beach':
        return {
          x: x + 2,
          z: c + 8,
          range: narrow ? 123 : 94,
          pitch: 23 * DEG,
          yaw: 47 * DEG - theta * 0.48,
        };
      case 'road':
        return {
          x: x + 1,
          z: road + 5,
          range: narrow ? 89 : 68,
          pitch: 31 * DEG,
          yaw: -123 * DEG - roadRot,
        };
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
          range: narrow ? 13 : 9.5,
          pitch: 11 * DEG,
          // Look diagonally down the shoulder, mirroring the camera for a right.
          yaw:
            (spot.from ?? spot.normal ?? 202) * DEG -
            ROT -
            Math.PI +
            (spot.side === 'right' ? -1 : 1) * 114 * DEG,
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
  interrupt(orbit = false) {
    if (this.flight) {
      this.target = { ...this.view };
      this.flight = null;
    }
    this.handControlled = true;
    this.events.manual?.(orbit);
    this.events.redraw();
  }
  step(now) {
    const v = this.view,
      t = this.target;
    if (this.flight) {
      const { start, ms, from: f } = this.flight;
      const progress = clamp((now - start) / ms);
      const k = ease(progress);
      const range = Math.exp(mix(Math.log(f.range), Math.log(t.range), k));
      const ratio = Math.max(f.range / t.range, t.range / f.range);
      // Travel in proportion to the changing ground footprint on long flights.
      const factor =
        ratio > 15 ? (range - f.range) / (t.range - f.range) : f.range > t.range ? 1 - (1 - k) ** 2 : k * k;
      Object.assign(v, {
        x: mix(f.x, t.x, factor),
        z: mix(f.z, t.z, factor),
        range,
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
    const moving =
      Math.abs(v.range - t.range) +
        Math.abs(v.pitch - t.pitch) +
        Math.abs(angleDelta(v.yaw, t.yaw)) +
        Math.abs(v.x - t.x) +
        Math.abs(v.z - t.z) >
      0.0001;
    // Leave the final paused frame at the exact requested pose. A later
    // redraw, e.g. stepping back one frame, must not move the camera.
    if (!moving) Object.assign(v, t);
    return moving;
  }
  zoom(mult, px = this.width * 0.5, py = this.height * 0.5) {
    this.interrupt(true);
    const old = this.target.range;
    const t = this.target;
    const min = this.events.minRange?.(t) ?? 8;
    const next = clamp(old * mult, min, Math.max(900000, this.island().range * 1.14));
    const k = 1 - next / Math.max(1, old);
    if (old > 150) this.pan((this.width / 2 - px) * k, (this.height / 2 - py) * k);
    t.range = next;
    const close = smooth(14, 330, next);
    if (!this.events.tracking?.() && t.pitch <= 1.45)
      t.pitch = (17 + 32 * close + 30 * smooth(2300, 25000, next)) * DEG;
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
      this.interrupt(this.drag.rotate || this.pointers.size === 2);
      if (this.pointers.size === 2) {
        const [ax, ay] = Array.from(this.pointers.values()).find(p => p !== old);
        const ratio = Math.hypot(ax - old[0], ay - old[1]) / Math.max(5, Math.hypot(ax - x, ay - y));
        this.zoom(clamp(ratio, 0.74, 1.26));
        this.target.yaw += angleDelta(Math.atan2(ay - old[1], ax - old[0]), Math.atan2(ay - y, ax - x));
        if (!this.events.tracking?.()) this.pan(dx * 0.5, dy * 0.5);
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
