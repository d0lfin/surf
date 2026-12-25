// Mesh designs adapted from the supplied Ahangama.html. Each function
// emits ONE local object. Geographic placement, level of detail, shadows,
// time of day and movement are handled by the scene, in metres.
import * as T from '../../vendor/three/three.module.min.js';
import { RIDER_HEIGHT } from '../break.js';

const PI = Math.PI,
  tau = 2 * PI,
  { sin, cos, sqrt, floor, abs, hypot } = Math;
const mix = (a, b, t) => a + (b - a) * t;

const sub = (a, b) => a.map((v, i) => v - b[i]),
  add = (a, b) => a.map((v, i) => v + b[i]),
  scale = (a, f) => a.map(v => v * f);
const unit = a => scale(a, 1 / (hypot(...a) || 1));
const cross = (a, b) => [a[1] * b[2] - b[1] * a[2], a[2] * b[0] - b[2] * a[0], a[0] * b[1] - b[0] * a[1]];
const blend = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
let seed = 38127;
function rand() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
const pick = a => a[floor(rand() * a.length)];
const colorCache = new Map();
function rgb(c) {
  if (typeof c !== 'string') return c;
  if (!colorCache.has(c)) {
    let u = parseInt(c.slice(1), 16);
    colorCache.set(c, [(u >> 16) / 255, ((u >> 8) & 255) / 255, (u & 255) / 255]);
  }
  return colorCache.get(c);
}
let buf = new Float32Array(1 << 15),
  cursor = 0;
function tri(a, b, c, col) {
  if (cursor + 18 > buf.length) {
    let n = new Float32Array(buf.length * 2);
    n.set(buf);
    buf = n;
  }
  let v = rgb(col);
  for (let p of [a, b, c]) {
    buf[cursor++] = p[0];
    buf[cursor++] = p[1];
    buf[cursor++] = p[2];
    buf[cursor++] = v[0];
    buf[cursor++] = v[1];
    buf[cursor++] = v[2];
  }
}
function quad(a, b, c, d, col) {
  tri(a, b, c, col);
  tri(a, c, d, col);
}
function box(x, y, z, w, h, d, col, yaw = 0) {
  let c = cos(yaw),
    s = sin(yaw),
    P = (i, j, k) => [x + (i * w * c + k * d * s) * 0.5, y + j * h * 0.5, z + (k * d * c - i * w * s) * 0.5];
  let a = P(-1, 1, -1),
    b = P(1, 1, -1),
    e = P(1, 1, 1),
    f = P(-1, 1, 1),
    g = P(-1, -1, -1),
    i = P(1, -1, -1),
    j = P(1, -1, 1),
    k = P(-1, -1, 1);
  quad(a, b, e, f, col);
  quad(g, i, j, k, col);
  quad(a, b, i, g, col);
  quad(b, e, j, i, col);
  quad(e, f, k, j, col);
  quad(f, a, g, k, col);
}
function beam(a, b, r, col, sides = 5) {
  let u = unit(sub(b, a)),
    v = unit(cross(u, abs(u[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0])),
    w = cross(u, v),
    la,
    lb;
  for (let i = 0; i <= sides; i++) {
    let t = (i * tau) / sides,
      o = add(scale(v, r * cos(t)), scale(w, r * sin(t))),
      na = add(a, o),
      nb = add(b, o);
    if (i) {
      quad(la, lb, nb, na, col);
      tri(a, la, na, col);
      tri(b, lb, nb, col);
    }
    la = na;
    lb = nb;
  }
}
const ico = (() => {
  let f = (1 + sqrt(5)) / 2,
    P = [
      [-1, f, 0],
      [1, f, 0],
      [-1, -f, 0],
      [1, -f, 0],
      [0, -1, f],
      [0, 1, f],
      [0, -1, -f],
      [0, 1, -f],
      [f, 0, -1],
      [f, 0, 1],
      [-f, 0, -1],
      [-f, 0, 1],
    ].map(unit);
  let F = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1],
  ].map(t => t.map(i => P[i]));
  let H = F.flatMap(([a, b, c]) => {
    let p = unit(add(a, b)),
      q = unit(add(b, c)),
      r = unit(add(a, c));
    return [
      [a, p, r],
      [p, b, q],
      [r, q, c],
      [p, q, r],
    ];
  });
  return [F, H];
})();
function ball(x, y, z, rx, ry, rz, col, detail = 0) {
  const p = a => [x + rx * a[0], y + ry * a[1], z + rz * a[2]];
  for (let [a, b, c] of ico[detail ? 1 : 0]) tri(p(a), p(b), p(c), col);
}
function architecture(kind, seed, detail) {
  function R() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const pick = a => a[Math.floor(R() * a.length)];
  const plaster = [
    '#fff3d4',
    '#fff2dd',
    '#ffedc5',
    '#f8e6d3',
    '#ffe8cb',
    '#fcf5e9',
    '#ffce78',
    '#f7a16d',
    '#98d5bd',
    '#bde5dd',
    '#f0cd9d',
  ];
  const clay = [
    '#c96037',
    '#d65d31',
    '#e78147',
    '#d6653c',
    '#e8754f',
    '#b85034',
    '#c85136',
    '#bc553d',
    '#c35835',
    '#bddee0',
    '#619697',
  ];
  const trim = ['#27827a', '#32706d', '#457877', '#875731', '#8a4333', '#2e7165', '#386080', '#517967'];
  const wood = '#81432a',
    dark = '#542e23',
    rail = '#a65d37',
    chalk = '#fff2d6',
    tea = '#308b7b',
    glass = '#23404a';
  const base = 0;
  function local(x, z) {
    const p = (u, v, w) => [x + u, base + v, z + w];
    function B(u, v, t, w, h, d, c) {
      box(x + u, base + v, z + t, w, h, d, c);
    }
    function line(a, b, r, c, n = 4) {
      beam(p(...a), p(...b), r, c, n);
    }
    function Q(a, b, c, d, col) {
      quad(p(...a), p(...b), p(...c), p(...d), col);
    }
    function T(a, b, c, col) {
      tri(p(...a), p(...b), p(...c), col);
    }
    // Vertical rectangles facing one of the four walls.
    function front(u, v, t, w, h, c, side = 1) {
      let l = u - (w / 2) * side,
        r = u + (w / 2) * side,
        a = v - h / 2,
        b = v + h / 2;
      Q([l, a, t], [r, a, t], [r, b, t], [l, b, t], c);
    }
    function side(u, v, t, w, h, c, s = 1) {
      let l = t + (w / 2) * s,
        r = t - (w / 2) * s,
        a = v - h / 2,
        b = v + h / 2;
      Q([u, a, l], [u, a, r], [u, b, r], [u, b, l], c);
    }
    function hip(w, d, y, h, c, level) {
      const r = Math.max(0.15, w - d * 0.82);
      function shape(a) {
        const X = w + (r - w) * a,
          Z = d * (1 - a),
          Y = y + h * a;
        return [
          [-X, Y, Z],
          [X, Y, Z],
          [X, Y, -Z],
          [-X, Y, -Z],
        ];
      }
      const foot = shape(0),
        tip = shape(1);
      const n = level > 1 ? 12 : 1;
      for (let j = 0; j < n; j++) {
        const a = shape(j / n),
          b = shape((j + 1) / n);
        for (let i = 0; i < 4; i++) {
          let k = (i + 1) % 4;
          let col = level > 1 ? ['#d76639', '#db703e', '#e57643', '#da6639'][j % 4] : c;
          if (i % 2 && j === n - 1) T(a[i], a[k], b[i], col);
          else Q(a[i], a[k], b[k], b[i], col);
        }
      }
      if (level > 1) {
        for (let i = 0; i < 4; i++) line(foot[i], tip[i], 0.115, '#ef8d52', 6);
        line(tip[0], tip[1], 0.13, '#ec8754', 6);
      }
      if (level > 0) B(0, y - 0.075, 0, 2 * w, 0.15, 2 * d, level === 1 ? '#904735' : dark);
      else {
        for (let i = 0; i < 4; i++) {
          let a = foot[i],
            b = foot[(i + 1) % 4];
          Q([a[0], y - 0.14, a[2]], [b[0], y - 0.14, b[2]], b, a, '#854537');
        }
        Q(foot[3], foot[2], foot[1], foot[0], wood);
      }
    }
    function deck(w, d, y, upstand, c) {
      B(0, y, 0, 2 * w, 0.22, 2 * d, c);
      const h = y + upstand;
      for (let s of [-1, 1]) {
        front(0, y + (upstand + 0.11) / 2, s * d, 2 * w, upstand - 0.11, c, s);
        side(s * w, y + (upstand + 0.11) / 2, 0, 2 * d, upstand - 0.11, c, s);
        Q([-w, h, d * s], [w, h, d * s], [w, h, (d - 0.13) * s], [-w, h, (d - 0.13) * s], chalk);
        Q([w * s, h, d], [(w - 0.13) * s, h, d], [(w - 0.13) * s, h, -d], [w * s, h, -d], chalk);
      }
    }
    function shade(u, y, t, w, d, h, col, s = 1) {
      let l = u - (s * w) / 2,
        r = u + (s * w) / 2,
        e = t + d * s;
      Q([l, y - h, e], [r, y - h, e], [r, y, t], [l, y, t], col);
      front(u, y - h - 0.075, e, w, 0.15, col, s);
      T([l, y, t], [l, y - h, t], [l, y - h, e], col);
      T([r, y, t], [r, y - h, e], [r, y - h, t], col);
    }
    function sash(u, v, t, w, h, c, s, level, isDoor = false) {
      front(u, v, t + s * 0.025, w, h, c, s);
      if (!level) return;
      const ww = w * 0.78,
        hh = isDoor ? h * 0.52 : h * 0.84,
        y = v + (isDoor ? h * 0.15 : 0);
      front(u, y, t + s * 0.045, ww, hh, glass, s);
      front(u, y, t + s * 0.06, 0.07, hh, c, s);
      if (level > 1) {
        front(u, y + 0.12, t + s * 0.065, ww, 0.065, c, s);
        if (!isDoor) {
          B(u, v - h / 2 - 0.025, t + s * 0.09, w + 0.28, 0.08, 0.23, '#e1ba86');
          for (let k of [-1, 1]) {
            B(u + k * w * 0.67, v, t + s * 0.07, w * 0.29, h, 0.095, c);
            for (let yy of [-0.47, 0.47])
              front(u + k * w * 0.67, v + yy, t + s * 0.131, w * 0.27, 0.07, '#22665c', s);
          }
        }
      }
    }
    return { p, B, Q, T, line, front, side, hip, deck, shade, sash };
  }
  function guesthouse() {
    const x = 0,
      z = 0;
    const { p, B, Q, line, side, hip, sash } = local(x, z);
    B(0, 0.14, 0, 14.4, 0.28, 9.3, '#e8c799');
    B(0, 0.07, 4.87, 8.5, 0.14, 0.53, '#dcac77');
    B(0, 3.54, -1.05, 14, 6.6, 6.9, chalk);
    B(0, 3.58, 0, 14.32, 0.32, 9.28, '#f6dfb4');
    B(0, 3.76, 0, 14.38, 0.075, 9.32, wood);
    B(0, 6.87, 0, 14.08, 0.14, 9.06, wood);
    hip(7.84, 5.25, 7.03, 2.4, '#e2733b', 2);
    // Glazed doors, louvred teak shutters and deep shaded first-floor arcade.
    for (let s of [-1, 1]) {
      const t = s === 1 ? 2.4 : -4.5;
      for (let u of [-5.25, -1.75, 1.75, 5.25]) {
        sash(u, 1.65, t, 1.62, 2.74, tea, s, 2, true);
        if (s === 1) sash(u, 5.12, t, 1.55, 2.61, tea, s, 2, true);
        else sash(u, 5.38, t, 1.55, 1.79, tea, s, 2);
      }
      for (let v of [1.95, 5.34])
        for (let t of [-2.7, 0.48]) {
          side(7.02 * s, v, t, 1.34, 1.84, tea, s);
          side(7.04 * s, v, t, 1.13, 1.61, glass, s);
          side(7.055 * s, v, t, 0.082, 1.6, tea, s);
          for (let j of [-1, 1]) B(s * 7.07, v, t + j * 0.91, 0.11, 1.82, 0.4, tea);
          B(7.1 * s, v - 0.96, t, 0.23, 0.09, 1.75, '#dfbe93');
        }
    }
    for (let i = 0; i <= 4; i++) {
      let u = -6.8 + 3.4 * i;
      B(u, 1.86, 4.26, 0.39, 3.2, 0.41, chalk);
      B(u, 0.52, 4.26, 0.53, 0.52, 0.52, '#f7e5c1');
      B(u, 2.78, 4.26, 0.51, 0.15, 0.5, '#fff0d3');
      B(u, 5.3, 4.23, 0.17, 3.12, 0.17, wood);
      for (let s of [-1, 1]) {
        if ((i === 0 && s === -1) || (i === 4 && s === 1)) continue;
        line([u, 6.21, 4.23], [u + s * 0.63, 6.82, 4.23], 0.065, wood);
        Q([u, 2.52, 4.47], [u + s * 0.36, 2.96, 4.47], [u + s * 0.72, 3.28, 4.47], [u, 3.28, 4.47], chalk);
        Q([u, 3.28, 4.47], [u + s * 1.7, 3.28, 4.47], [u + s * 1.7, 3.46, 4.47], [u, 3.46, 4.47], chalk);
      }
      if (i === 4) continue;
      for (let j = 1; j < 11; j++) B(u + (j * 3.4) / 11, 4.22, 4.3, 0.055, 0.92, 0.065, rail);
      line([u + 1.7, 6.79, 3.5], [u + 1.7, 6.15, 3.5], 0.022, dark);
      ball(...p(u + 1.7, 6.0, 3.5), 0.26, 0.32, 0.26, '#ffb84e');
      B(u + 1.7, 0.97, 3.57, 1.34, 0.12, 0.76, '#b9743d');
      B(u + 1.7, 0.58, 3.57, 0.14, 0.78, 0.14, wood);
      for (let j of [-1, 1]) {
        B(u + 1.7 + j * 0.96, 0.67, 3.6, 0.47, 0.12, 0.57, rail);
        B(u + 1.7 + j * 1.16, 0.85, 3.6, 0.08, 1.1, 0.56, wood);
        B(u + 1.7 + j * 0.76, 0.45, 3.6, 0.07, 0.37, 0.45, wood);
      }
    }
    B(0, 4.68, 4.3, 14.1, 0.12, 0.16, rail);
    B(0, 3.97, 4.3, 14, 0.095, 0.11, rail);
    for (let s of [-1, 1]) {
      B(6.88 * s, 4.68, 3.35, 0.17, 0.12, 2.06, wood);
      for (let j = 1; j < 6; j++) B(6.88 * s, 4.2, 2.45 + j * 0.3, 0.055, 0.9, 0.08, rail);
      // Bougainvillea planted on the two ends of the arcade.
      line([7.24 * s, 0.1, 4.28], [7.17 * s, 3.94, 4.6], 0.11, wood);
      for (let i = 0; i < 10; i++) {
        const u = (7.1 + 0.63 * (R() - 0.55) - Math.max(0, i - 5) * 0.4) * s,
          y = 1 + i * 0.36 + 0.45 * R(),
          t = 4.48 + 0.38 * R();
        ball(...p(u, y, t), 0.61, 0.62, 0.48, pick(['#2c7d43', '#3b8446', '#548842']));
        ball(
          ...p(u + s * 0.13, y + 0.22, t + 0.25),
          0.49,
          0.4,
          0.43,
          pick(['#ef2956', '#ea1245', '#ff516a', '#c41d48'])
        );
      }
    }
  }
  function surfShop() {
    const x = 0,
      z = 0;
    const { p, B, Q, T, line, front, side, shade, sash } = local(x, z);
    B(0, 0.09, 0, 11.7, 0.18, 8, '#976445');
    B(0, 1.76, -1.3, 11.4, 3.24, 5.18, wood);
    for (let i = 0; i < 32; i++)
      front(-5.52 + i * 0.356, 1.66, -3.902, 0.327, 2.88, ['#a36139', '#92552d', '#aa6e42'][i % 3], -1);
    sash(0, 1.31, -3.937, 1.4, 2.4, '#236c65', -1, 1, true);
    for (let k of [-1, 1]) sash(k * 3.32, 1.8, -3.93, 2.48, 1.34, '#ebc689', -1, 1);
    shade(0, 2.88, -3.91, 3, 0.9, 0.42, '#e89440', -1);
    for (let k of [-1, 1]) {
      side(5.714 * k, 1.7, -1.3, 4.91, 2.97, '#9b6540', k);
      for (let j = 0; j < 15; j++)
        side(5.736 * k, 1.72, -3.53 + j * 0.32, 0.24, 3.05, pick(['#bd8051', '#815137', '#ad734f']), k);
      side(5.76 * k, 1.89, -1.52, 1.98, 1.38, dark, k);
      T([5.7 * k, 3.17, -4.1], [5.7 * k, 3.17, 4.1], [5.7 * k, 4.9, 0], rail);
      for (let j = 0; j < 14; j++) {
        let u = -6.28 + 0.9 * j;
        Q(
          [u, 3.18, 4.55 * k],
          [u + 0.9, 3.18, 4.55 * k],
          [u + 0.9, 4.92, 0],
          [u, 4.92, 0],
          pick(['#37b6b4', '#54c7c3', '#71c6bc', '#58bdb9'])
        );
        line([u, 3.18, 4.55 * k], [u, 4.92, 0], 0.035, '#91d8c8');
      }
      B(0, 3.1, k * 4.48, 12.58, 0.17, 0.14, dark);
      for (let s of [-1, 1]) line([6.29 * s, 3.18, k * 4.55], [6.29 * s, 4.92, 0], 0.1, '#b9713f');
    }
    B(0, 4.94, 0, 12.65, 0.12, 0.22, '#43a79d');
    for (let i = 0; i < 4; i++) {
      let u = -5.58 + i * 3.72;
      B(u, 1.66, 3.77, 0.16, 3.02, 0.16, '#a16a42');
      if (i === 3) continue;
      front(u + 1.86, 1.61, 1.32, 3.25, 2.85, '#302f2c');
      B(u + 1.86, 1.11, 1.76, 3.64, 0.15, 0.69, '#d9a660');
      line([u + 1.86, 3.42, 3.15], [u + 1.86, 2.87, 3.15], 0.021, dark);
      ball(...p(u + 1.86, 2.72, 3.15), 0.19, 0.25, 0.19, '#ffbf6a');
      if (i > 0)
        for (let k = 0; k < 4; k++) {
          let a = u + 0.49 + k * 0.87;
          B(a, 0.75, 2.49, 0.46, 0.12, 0.45, '#eda949');
          B(a, 0.45, 2.49, 0.13, 0.61, 0.13, wood);
        }
    }
    B(-3, 0.26, 4.07, 5.62, 0.12, 0.41, wood);
    B(-3, 1.6, 3.85, 5.68, 0.14, 0.13, wood);
    // Six boards with a parallel wood stringer and a coloured nose.
    for (let i = 0; i < 6; i++) {
      let u = -5.22 + i * 0.89,
        h = 2.21 + 0.53 * R(),
        c = ['#fc9e21', '#fff5dc', '#44bddb', '#ffe3aa', '#e9402c', '#fcd348'][i];
      const P = (t, off) => [u + off + 0.12 * t, 0.29 + t * h, 4.21 - 0.29 * t];
      let f = [0, 0.1, 0.26, 0.56, 0.78, 0.9, 1],
        w = [0.13, 0.24, 0.31, 0.32, 0.26, 0.19, 0.026];
      for (let j = 0; j < 6; j++) {
        const a = f[j],
          b = f[j + 1];
        Q(P(a, -w[j]), P(a, w[j]), P(b, w[j + 1]), P(b, -w[j + 1]), j === 5 && i % 2 ? '#128b90' : c);
      }
      line([u, 0.29, 4.23], [u + 0.12, 0.29 + h, 3.94], 0.013, '#c79764');
    }
  }
  function home(x, z, w, d, shop, near) {
    const { p, B, Q, front, side, hip, deck, shade, sash } = local(x, z);
    const flat = kind === 'flat';
    const levels = flat ? 2 : 1;
    const h = levels * 3.22 + 0.14,
      wall = pick(plaster),
      frames = pick(trim),
      roof = pick(clay);
    const veranda = shop && R() < 0.55,
      l = near ? 1 : 0;
    let u = w * 0.5,
      t = d * 0.5;
    B(0, h * 0.5 - 0.69, 0, w, h + 1.38, d, wall);
    if (flat) {
      deck(u + 0.23, t + 0.24, h, 0.52, wall);
      if (R() < 0.66) {
        B(-u * 0.4, h + 0.94, -t * 0.45, 2.6, 1.76, 2, wall);
        if (near) B(-u * 0.4, h + 1.84, -t * 0.45, 2.85, 0.17, 2.24, chalk);
      }
      if (near || R() < 0.4) lineTank();
      function lineTank() {
        beam(p(u * 0.45, h + 0.09, -0.9), p(u * 0.45, h + 1.48, -0.9), 0.77, '#333a3f', near ? 8 : 5);
      }
    } else hip(u + 0.61, t + 0.64, h, 1.33 + R() * 0.93, roof, l);
    for (let s of [1, -1]) {
      if (!near && !shop && s < 0) continue;
      let door = R() < 0.5 ? 1 : -1;
      for (let j = 0; j < levels; j++) {
        const y = j * 3.22;
        for (let k of [-1, 0, 1]) {
          const isDoor = k === door && (j === 0 || (veranda && s > 0));
          sash(
            k * u * 0.61,
            y + (isDoor ? 1.26 : 1.75),
            t * s,
            isDoor ? 1.27 : 1.49,
            isDoor ? 2.43 : 1.46,
            frames,
            s,
            l,
            isDoor
          );
          if (near && !isDoor) {
            for (let edge of [-1, 1])
              front(k * u * 0.61 + edge * 0.94, y + 1.75, t * s + 0.055 * s, 0.28, 1.46, frames, s);
            B(k * u * 0.61, y + 0.96, t * s + 0.086 * s, 1.76, 0.11, 0.21, '#e1c9a0');
          }
        }
        if (near || j === 0)
          for (let k of [-1, 1]) {
            side((u + 0.03) * s, y + 1.82, t * 0.5 * k, 1.42, 1.34, frames, s);
            if (near) {
              side((u + 0.05) * s, y + 1.82, t * 0.5 * k, 1.22, 1.14, glass, s);
              side((u + 0.07) * s, y + 1.82, t * 0.5 * k, 0.08, 1.14, frames, s);
            }
          }
        if (j > 0 && !veranda) front(0, y, t * s + 0.035 * s, w, 0.16, chalk, s);
      }
      if (near) front(0, 0.12, t * s + 0.035 * s, w, 0.24, '#ae8662', s);
      if (shop && s > 0) {
        if (veranda) {
          B(0, 3.02, t + 0.61, w + 0.19, 0.23, 1.47, flat ? chalk : wood);
          for (let i of [-1, 0, 1]) B(i * (u - 0.18), 1.37, t + 1.11, 0.22, 3.11, 0.22, flat ? chalk : wood);
          if (levels > 1) {
            B(0, 4.04, t + 1.21, w, 0.12, 0.14, wood);
            for (let i = 0; i <= (near ? 12 : 4); i++) {
              let k = i / (near ? 12 : 4);
              if (near) B((k - 0.5) * w, 3.57, t + 1.21, 0.085, 0.93, 0.1, wood);
              else front((k - 0.5) * w, 3.57, t + 1.21, 0.12, 0.95, wood);
            }
          }
        } else {
          const c = pick(['#ffb832', '#31a69e', '#e95333', '#368c96', '#288c72']);
          shade(0, 2.77, t + 0.04, w - 0.24, 1.21, 0.44, c, s);
          if (near && R() < 0.67)
            for (let i = 0; i < 6; i++) {
              const l = -u + 0.13 + ((w - 0.24) * i) / 6,
                r = l + (w - 0.24) / 12;
              Q([l, 2.35, t + 1.25], [r, 2.35, t + 1.25], [r, 2.79, t + 0.04], [l, 2.79, t + 0.04], chalk);
            }
        }
      }
    }
  }
  if (kind === 'villa') guesthouse();
  else if (kind === 'boards') surfShop();
  else home(0, 0, 10, 8, true, detail > 0);
}
function ahangamaPropFrame(x, y, z, dir) {
  const p = (u, v, w) => [x + dir * u, y + v, z + dir * w];
  const b = (u, v, w, l, h, d, c) => box(...p(u, v, w), l, h, d, c);
  const rod = (a, b, r, c, n = 5) => beam(p(...a), p(...b), r, c, n);
  const q = (a, b, c, d, col) => quad(p(...a), p(...b), p(...c), p(...d), col);
  const fan = (ring, col) => {
    for (let i = 2; i < ring.length; i++) tri(p(...ring[0]), p(...ring[i - 1]), p(...ring[i]), col);
  };
  // An octagonal body section, with a shorter or narrower nose as needed.
  function rim(v, tail, nose, w, cut, fw = w) {
    return [
      [tail + cut, v, w],
      [nose - cut, v, fw],
      [nose, v, fw - cut],
      [nose, v, cut - fw],
      [nose - cut, v, -fw],
      [tail + cut, v, -w],
      [tail, v, cut - w],
      [tail, v, w - cut],
    ];
  }
  function skin(lo, hi, col) {
    for (let i = 0; i < lo.length; i++) {
      const j = (i + 1) % lo.length;
      q(lo[i], lo[j], hi[j], hi[i], col);
    }
  }
  function disc(u, v, w, r, axis, n = 8) {
    const points = [];
    for (let i = 0; i < n; i++) {
      const a = (i * 2 * Math.PI) / n,
        dx = r * Math.cos(a),
        dy = r * Math.sin(a);
      points.push(axis === 'x' ? [u, v + dx, w + dy] : [u + dx, v + dy, w]);
    }
    return points;
  }
  function lamp(u, v, w, r, col, n = 8) {
    fan(disc(u, v, w, r, 'x', n), col);
  }
  function wheel(u, w, r, h, side) {
    const tire = '#232836',
      a = disc(u, r, w - h, r, 'z'),
      c = disc(u, r, w + h, r, 'z');
    skin(a, c, tire);
    fan(a.slice().reverse(), tire);
    fan(c, tire);
    for (const s of side ? [side] : [-1, 1]) {
      let cap = disc(u, r, w + s * (h + 0.012), r * 0.57, 'z');
      fan(s > 0 ? cap : cap.reverse(), '#d7c6ac');
      cap = disc(u, r, w + s * (h + 0.022), r * 0.29, 'z', 6);
      fan(s > 0 ? cap : cap.reverse(), '#56606a');
    }
  }
  return { p, b, rod, q, rim, skin, fan, wheel, lamp };
}

function bus(x, y, z, dir = 1) {
  const { b, q, rim, skin, fan, wheel, lamp } = ahangamaPropFrame(x, y, z, dir);
  const red = '#df3426',
    cherry = '#ae2921',
    cream = '#ffebc5',
    navy = '#153445',
    glass = '#214452',
    metal = '#a6bab9';
  const base = rim(0.44, -4.67, 4.67, 1.18, 0.19);
  const waist = rim(1.48, -4.7, 4.7, 1.2, 0.17);
  const edge = rim(1.56, -4.7, 4.7, 1.2, 0.17);
  const top = rim(2.51, -4.68, 4.68, 1.18, 0.17);
  const brow = rim(2.7, -4.68, 4.68, 1.18, 0.17);
  const roof = rim(2.9, -4.57, 4.57, 0.96, 0.14);
  fan(base.slice().reverse(), cherry);
  skin(base, waist, red);
  skin(waist, edge, cream);
  skin(edge, top, red);
  skin(top, brow, red);
  skin(brow, roof, '#f9d4a9');
  fan(roof, cream);
  b(0, 0.39, 0, 8.2, 0.23, 1.89, '#37303a');
  for (const s of [-1, 1]) {
    const side = (a, v, h, d, col, w = 1.211) => {
      const l = s === 1 ? a : h,
        r = s === 1 ? h : a;
      q([l, v, s * w], [r, v, s * w], [r, d, s * w], [l, d, s * w], col);
    };
    for (const pos of [-2.88, 2.88]) wheel(pos, s * 1.11, 0.49, 0.18, s);
    side(-4.52, 0.62, 4.52, 0.667, '#ffb251');
    side(-4.51, 2.47, 4.51, 2.52, cream);
    for (let i = 0; i < 8; i++) {
      let a = -4.44 + i * 1.125,
        h = a + 1.03;
      const door = s === -1 && (i === 0 || i === 6);
      if (door) {
        side(a, 0.46, h, 2.44, navy);
        side(a + 0.046, 0.52, h - 0.046, 1.53, cherry, 1.229);
        side(a + 0.048, 1.58, h - 0.048, 2.39, glass, 1.229);
        side(a + 0.49, 0.46, a + 0.542, 2.44, cream, 1.245);
      } else {
        side(a, 1.59, h, 2.44, i % 3 === 0 ? navy : glass);
        side(a, 2.22, h, 2.26, metal, 1.23);
      }
    }
    // Divided windshield, rear glass, tail lights and chrome bumpers.
    const face = (f, v, a, d, h, col) => q([f, v, h], [f, v, a], [f, d, a], [f, d, h], col);
    face(4.713, 1.59, 0.055 * s, 2.42, 0.991 * s, '#325768');
    face(-4.711, 1.66, 0.044 * s, 2.4, 0.924 * s, navy);
    face(-4.714, 0.82, 0.76 * s, 1.1, 0.948 * s, '#ff9b2e');
    lamp(4.726, 1.004, 0.787 * s, 0.163, metal);
    lamp(4.742, 1.004, 0.787 * s, 0.115, '#fff5ce');
    b(s * 4.68, 0.54, 0, 0.19, 0.16, 2.31, metal);
    b(4.26, 2.13, 1.356 * s, 0.12, 0.32, 0.14, navy);
  }
  const front = (f, v, w, h, col) => q([f, v, w], [f, v, -w], [f, v + h, -w], [f, v + h, w], col);
  front(4.712, 0.671, 0.538, 0.627, '#492d30');
  for (let i = 0; i < 4; i++) front(4.725, 0.735 + i * 0.151, 0.5, 0.034, metal);
  front(4.737, 0.69, 0.026, 0.55, metal);
  front(4.75, 0.508, 0.26, 0.133, '#ffbc32');
  front(4.719, 2.437, 0.68, 0.238, navy);
  front(4.73, 2.527, 0.412, 0.055, '#ffcc6d');
  // Small roof vents on a cream-painted roof.
  for (const u of [-2.58, 1.32]) b(u, 2.929, 0, 0.67, 0.074, 0.65, '#efcaab');
}

function tuk(x, y, z, dir = 1, color = '#14886a') {
  const { p, b, rod, q, rim, skin, fan, wheel, lamp } = ahangamaPropFrame(x, y, z, dir);
  const black = '#242539',
    gold = '#ffc04a',
    chrome = '#e1ddc2',
    glass = '#315965';
  const chassis = rim(0.225, -1.23, 1.02, 0.614, 0.117, 0.448);
  const sill = rim(0.402, -1.25, 1.05, 0.651, 0.105, 0.481);
  skin(chassis, sill, color);
  fan(sill, '#3b3a43');
  const trunk = rim(0.882, -1.22, -0.41, 0.655, 0.105);
  skin(rim(0.365, -1.25, -0.41, 0.652, 0.105), trunk, color);
  fan(trunk, '#64372b');
  const hood = rim(1.014, 0.663, 1.168, 0.535, 0.129, 0.464);
  skin(rim(0.37, 0.663, 1.06, 0.53, 0.128, 0.462), hood, color);
  skin(hood, rim(1.064, 0.663, 1.166, 0.537, 0.129, 0.465), gold);
  const roof = rim(1.634, -1.232, 0.855, 0.688, 0.18, 0.603);
  const crown = rim(1.78, -1.143, 0.801, 0.537, 0.125, 0.506);
  skin(roof, crown, black);
  fan(crown, '#323449');
  skin(trunk, rim(1.65, -1.21, -0.57, 0.66, 0.16), black);
  q([-1.24, 1.117, -0.362], [-1.24, 1.117, 0.362], [-1.235, 1.49, 0.362], [-1.235, 1.49, -0.362], glass);
  q([1.173, 1.062, 0.374], [1.173, 1.062, -0.374], [0.866, 1.644, -0.444], [0.866, 1.644, 0.444], glass);
  for (const s of [-1, 1]) {
    wheel(-0.81, s * 0.621, 0.256, 0.106, s);
    b(-0.53, 1.229, s * 0.64, 0.075, 0.88, 0.065, black);
    q(
      [1.17, 1.06, s * 0.372],
      [0.734, 1.06, s * 0.53],
      [0.625, 1.642, s * 0.59],
      [0.865, 1.642, s * 0.439],
      black
    );
    b(-0.05, 0.426, s * 0.64, 1.374, 0.042, 0.049, gold);
    b(0.669, 0.698, s * 0.506, 0.055, 0.798, 0.067, chrome);
    lamp(1.185, 0.84, s * 0.273, 0.061, '#ff9623', 6);
    b(-1.25, 0.67, s * 0.443, 0.046, 0.16, 0.108, '#db3b30');
  }
  wheel(1.084, 0, 0.252, 0.11, 0);
  b(1.198, 0.506, 0, 0.523, 0.104, 0.334, color);
  lamp(1.188, 0.74, 0, 0.163, black);
  lamp(1.202, 0.74, 0, 0.127, '#fff2b0');
  // Bench and a small driver silhouette visible through the open sides.
  b(-0.38, 0.616, 0, 0.51, 0.188, 1.12, '#60342d');
  b(0.324, 0.594, 0, 0.446, 0.238, 0.535, black);
  b(0.274, 0.964, 0, 0.3, 0.535, 0.432, '#e1ece9');
  ball(...p(0.32, 1.343, 0), 0.145, 0.171, 0.143, '#874933');
  ball(...p(0.295, 1.421, 0), 0.155, 0.121, 0.159, black);
  for (const s of [-1, 1]) rod([0.307, 1.115, s * 0.21], [0.66, 0.974, s * 0.221], 0.056, '#874933', 4);
}

function parasol(x, y, z, color = '#ffc330') {
  const { p, b, q, rod } = ahangamaPropFrame(x, y, z, 1);
  const wood = '#a76538',
    linen = '#fff4d8';
  rod([0, -0.08, 0], [0, 2.54, 0], 0.045, wood, 6);
  const radial = (i, r, v) => p(r * Math.cos((i * Math.PI) / 6), v, r * Math.sin((i * Math.PI) / 6));
  const top = p(0, 2.51, 0);
  for (let i = 0; i < 12; i++) {
    const c = i % 2 ? linen : color;
    const a = radial(i, 0.903, 2.336),
      d = radial(i + 1, 0.903, 2.336);
    const e = radial(i, 1.49, 2.078),
      f = radial(i + 1, 1.49, 2.078);
    tri(top, d, a, c);
    quad(a, d, f, e, c);
    const g = radial(i, 1.49, 1.976),
      h = radial(i + 1, 1.49, 1.976);
    quad(e, f, h, g, c);
    tri(g, h, radial(i + 0.5, 1.44, 1.914), c);
  }
  ball(...p(0, 2.533, 0), 0.069, 0.061, 0.069, wood);
  // Two reclining beach chairs, both facing the ocean.
  for (const s of [-1, 1]) {
    const u = s * 0.614;
    for (const w of [-0.079, 1.037]) b(u, 0.134, w, 0.647, 0.304, 0.071, wood);
    b(u, 0.31, 0.527, 0.712, 0.086, 1.55, wood);
    b(u, 0.382, 0.527, 0.648, 0.075, 1.534, linen);
    q(
      [u - 0.352, 0.35, -0.24],
      [u + 0.352, 0.35, -0.24],
      [u + 0.352, 0.759, -0.843],
      [u - 0.352, 0.759, -0.843],
      wood
    );
    q(
      [u - 0.314, 0.396, -0.216],
      [u + 0.314, 0.396, -0.216],
      [u + 0.314, 0.803, -0.817],
      [u - 0.314, 0.803, -0.817],
      linen
    );
    b(u, 0.746, -0.654, 0.539, 0.105, 0.18, '#fff8e6');
  }
}

function outrigger(x, y, z) {
  const { p, b, rod } = ahangamaPropFrame(x, y, z, 1);
  const gold = '#ffb428',
    blue = '#087eac',
    dark = '#13516a',
    wood = '#87482b';
  // A shallow V-bottomed hull with a raised bow and stern and a hollow interior.
  const stations = [
    [-3.29, 0.012, 0.514, 0.986],
    [-2.75, 0.236, 0.163, 0.723],
    [-1.71, 0.376, 0.018, 0.593],
    [-0.14, 0.422, -0.054, 0.565],
    [1.79, 0.366, 0.022, 0.638],
    [2.758, 0.224, 0.233, 0.803],
    [3.25, 0.013, 0.674, 1.137],
  ];
  let last;
  for (const [u, w, k, d] of stations) {
    const point = (v, f) => p(u, k + (d - k) * v, w * f);
    const row = [
      point(0, 0),
      point(0.307, 0.724),
      point(0.792, 1),
      point(1, 1),
      point(1, 0.82),
      point(0.312, 0.526),
      point(0.312, -0.526),
      point(1, -0.82),
      point(1, -1),
      point(0.792, -1),
      point(0.307, -0.724),
      point(0, 0),
    ];
    const paint = [dark, blue, gold, wood, '#287588', '#194561', '#3d8491', wood, gold, blue, dark];
    if (last) for (let i = 0; i < paint.length; i++) quad(last[i], row[i], row[i + 1], last[i + 1], paint[i]);
    last = row;
  }
  for (const u of [-1.85, 0, 1.95]) b(u, 0.51, 0, 0.281, 0.071, u === 0 ? 0.735 : 0.656, '#c5854b');
  const float = [
    [-2.42, 0.372, 1.632],
    [-1.88, 0.124, 1.632],
    [1.907, 0.124, 1.632],
    [2.4, 0.379, 1.632],
  ];
  for (let i = 0; i < 3; i++) rod(float[i], float[i + 1], 0.113, i === 1 ? '#c27936' : gold, 6);
  for (const u of [-1.17, 1.17]) {
    rod([u, 0.674, -0.478], [u, 0.685, 0.907], 0.052, wood);
    rod([u, 0.685, 0.907], [u, 0.255, 1.644], 0.05, '#b97938');
    rod([u, 0.255, 1.644], [u, 0.115, 1.644], 0.058, wood);
    b(u, 0.644, 0.341, 0.13, 0.14, 0.088, '#ebc471');
    b(u, 0.645, -0.335, 0.13, 0.14, 0.088, '#ebc471');
  }
}

// Coconut palms. Each blade is folded down its spine. Staggering the
// outer edges of consecutive strips cuts little gaps into the silhouette.
function palm(x, y, z, h, detail = 1, leanX = undefined, leanZ = undefined) {
  const tau = Math.PI * 2,
    spin = rand() * tau,
    dir = rand() * tau,
    reach = h * (0.08 + 0.25 * rand());
  const dx = leanX ?? Math.cos(dir) * reach,
    dz = leanZ ?? Math.sin(dir) * reach;
  const r = Math.max(0.105, Math.min(0.24, 0.075 + h * 0.009)) * (0.91 + 0.2 * rand());
  const crown = [x + dx, y + h, z + dz];
  const bark =
    rand() < 0.48
      ? ['#79543e', '#987356', '#ab8768', '#a47a54', '#8f6846']
      : ['#765847', '#956f55', '#ae8a6c', '#b48d68', '#927454'];
  const levels = detail === 0 ? [0, 1] : detail === 1 ? [0, 0.16, 0.64, 1] : [0, 0.065, 0.3, 0.62, 0.91, 1];
  const radii =
    detail === 0 ? [1.6, 0.89] : detail === 1 ? [1.63, 1.08, 0.89, 0.82] : [1.82, 1.18, 1, 0.87, 0.79, 1.08];
  const sides = detail === 0 ? 3 : detail === 1 ? 4 : 5;
  let last;
  for (let j = 0; j < levels.length; j++) {
    const t = levels[j],
      k = t * (1.5 - 0.5 * t),
      ring = [];
    for (let i = 0; i < sides; i++) {
      const a = spin + (tau * i) / sides;
      ring.push([
        x + k * dx + Math.cos(a) * r * radii[j],
        y + h * t - (j === 0 ? 0.1 : 0),
        z + k * dz + Math.sin(a) * r * radii[j],
      ]);
    }
    if (j) {
      const col = bark[detail === 0 ? 2 : j - 1];
      for (let i = 0; i < sides; i++) {
        const n = (i + 1) % sides;
        quad(last[i], ring[i], ring[n], last[n], col);
      }
    }
    last = ring;
  }
  const span = Math.min(5.4, h * 0.24 + 1.62) * (0.92 + 0.16 * rand());
  const greens =
    rand() < 0.54
      ? [
          ['#1a6750', '#327e41'],
          ['#34843e', '#619f38'],
          ['#66a53a', '#a7c741'],
          ['#a0c039', '#ced74b'],
        ]
      : [
          ['#186555', '#287e53'],
          ['#278244', '#499748'],
          ['#4ba443', '#7fbc42'],
          ['#8aba38', '#b5cf48'],
        ];
  const count = detail === 0 ? 7 : detail === 1 ? 10 : 12;
  for (let i = 0; i < count; i++) {
    const tier = (i + 0.3 * rand()) / count;
    const a = spin + i * 2.39996323 + 0.33 * (rand() - 0.5),
      ux = Math.cos(a),
      uz = Math.sin(a);
    const length = span * (0.88 + 0.23 * rand()) * (1 - 0.39 * tier ** 4 - 0.13 * (1 - tier) ** 5);
    const droop = span * (-0.74 + 1.32 * tier + 0.2 * (rand() - 0.5));
    const bow = span * (0.27 + 0.14 * rand()),
      bend = length * 0.21 * (rand() - 0.5);
    const width = span * (0.112 + 0.031 * rand()) * (detail === 0 ? 1.26 : 1),
      roll = rand() - 0.5;
    const pair = greens[Math.min(3, Math.floor(tier * 3.4 + 0.42 * rand()))];
    const colors = rand() > 0.5 ? [pair[1], pair[0]] : pair;
    // The tips bend back down and to the side. The two sides of the
    // folded leaf have different slopes, so highlights move across them.
    function point(t, s = 0, shift = 0) {
      const w = s * width * Math.sin(Math.PI * t) ** 0.68;
      const v = t + shift,
        f = length * v * (1.17 - 0.17 * v),
        b = bend * v * v + w;
      return [
        crown[0] + ux * f - uz * b,
        crown[1] + droop * v + 4 * bow * v * (1 - v) - Math.abs(w) * 0.51 + roll * w,
        crown[2] + uz * f + ux * b,
      ];
    }
    if (detail === 0) {
      const left = point(0.48, 1),
        right = point(0.48, -1),
        joint = point(0.39),
        tip = point(1);
      tri(crown, left, joint, colors[0]);
      tri(joint, left, tip, colors[0]);
      tri(crown, joint, right, colors[1]);
      tri(joint, tip, right, colors[1]);
      continue;
    }
    const parts = detail === 2 ? 5 : 3;
    const rib = Array.from({ length: parts + 1 }, (_, j) => point(j / parts));
    for (let k = 0; k < 2; k++) {
      const s = k === 0 ? 1 : -1,
        col = colors[k];
      for (let j = 0; j < parts; j++) {
        const p = rib[j],
          q = rib[j + 1];
        const e = j === 0 ? p : point(j / parts, s, detail === 2 ? 0.098 + 0.022 * rand() : 0.091);
        const f = j === parts - 1 ? q : point((j + 1) / parts, s, 0.044 + 0.021 * rand());
        if (j > 0) k === 0 ? tri(p, e, q, col) : tri(p, q, e, col);
        if (j < parts - 1) k === 0 ? tri(e, f, q, col) : tri(e, q, f, col);
      }
    }
  }
  if (detail > 0) {
    // Two newly opening spears at the heart of the crown.
    for (let i = 0; i < 2; i++) {
      const a = spin + 2.7 * i,
        u = Math.cos(a),
        v = Math.sin(a);
      const c = [crown[0] + u * span * 0.21, crown[1] + span * 0.5, crown[2] + v * span * 0.21];
      const tip = [
        crown[0] + u * span * 0.45,
        crown[1] + span * (0.63 + 0.1 * rand()),
        crown[2] + v * span * 0.45,
      ];
      for (const s of [-1, 1]) {
        const b = [c[0] - s * v * span * 0.06, c[1] - 0.12, c[2] + s * u * span * 0.06],
          col = s === 1 ? '#a1be39' : '#77ac36';
        tri(crown, b, c, col);
        tri(c, b, tip, col);
      }
    }
  }
  if (detail === 2) {
    for (let j = 0; j < 3; j++) {
      const a = spin + j * 2.09,
        u = crown[0] + Math.cos(a) * r * 1.52,
        v = crown[2] + Math.sin(a) * r * 1.52;
      const cy = crown[1] - r * (1.3 + rand());
      const b = [u, cy - r * 1.28, v],
        t = [u, cy + r * 1.27, v],
        col = ['#cda142', '#9eab43', '#d18c32'][j];
      const q = [
        [u + r, cy, v],
        [u - 0.5 * r, cy, v + 0.87 * r],
        [u - 0.5 * r, cy, v - 0.87 * r],
      ];
      for (let m = 0; m < 3; m++) {
        tri(q[m], t, q[(m + 1) % 3], col);
        tri(q[(m + 1) % 3], b, q[m], col);
      }
    }
  }
}

// Rounded mango, taller jackfruit and broad umbrella-shaped shade trees.
function leafy(x, y, z, h, detail = 1) {
  const palette = [
    ['#216d48', '#328647', '#51a04a', '#78b743'],
    ['#205f4c', '#277d5a', '#389159', '#65a949'],
    ['#376e37', '#578d35', '#76a837', '#a6bf44'],
    ['#196253', '#247c5b', '#449b5b', '#6aaa52'],
    ['#296b40', '#398346', '#519a3d', '#81b637'],
  ][Math.floor(rand() * 5)];
  const kind = Math.floor(rand() * 3),
    r = h * [0.39, 0.295, 0.52][kind] * (0.9 + 0.2 * rand());
  const ry = h * [0.33, 0.4, 0.24][kind],
    cy = y + h - ry;
  const a = rand() * Math.PI * 2,
    cx = x + Math.sin(a) * h * 0.05,
    cz = z + Math.cos(a) * h * 0.05;
  const wood = rand() < 0.5 ? '#835b40' : '#795440';
  if (!detail) {
    beam([x, y - 0.08, z], [cx, cy, cz], h * 0.041, wood, 3);
    ball(cx, cy, cz, r, ry, r * 0.93, palette[1 + Math.floor(rand() * 2)]);
    return;
  }
  beam([x, y - 0.1, z], [cx, cy, cz], h * 0.04, wood, detail === 2 ? 5 : 4);
  ball(cx, cy, cz, r * 0.83, ry, r * 0.76, palette[2]);
  const count = detail === 1 ? 2 : 5;
  for (let j = 0; j < count; j++) {
    const ang = a + (j * Math.PI * 2) / count + 0.34 * rand();
    const scale = 0.53 + 0.23 * rand(),
      bx = cx + Math.cos(ang) * r * 0.58,
      bz = cz + Math.sin(ang) * r * 0.58;
    const by = cy - (0.04 + 0.48 * rand()) * ry;
    if (detail === 2 && j % 2 === 0) beam([cx, cy - ry * 0.98, cz], [bx, by, bz], h * 0.022, wood, 3);
    ball(bx, by, bz, r * scale, ry * scale, r * scale * 0.94, palette[j === 0 ? 1 : Math.floor(rand() * 3)]);
  }
  if (detail === 2)
    ball(cx + r * 0.2, cy + ry * 0.51, cz + r * 0.17, r * 0.57, ry * 0.55, r * 0.57, palette[3]);
}

function bush(x, y, z, h, detail = 1) {
  const hue = rand(),
    a = rand() * Math.PI * 2;
  if (detail === 0 || hue < 0.37) {
    const c = ['#397f41', '#6ea937', '#287a50', '#80b340', '#579936'][Math.floor(rand() * 5)];
    ball(x, y + h * 0.38, z, h * (0.65 + 0.54 * rand()), h * 0.62, h * (0.6 + 0.3 * rand()), c);
    return;
  }
  // Splayed, folded banana leaves with a raised midrib.
  const base = [x, y - 0.05, z],
    count = detail === 2 ? 9 : 7;
  const cols = hue > 0.78 ? ['#749b2f', '#96b62d', '#c2cd3c'] : ['#207547', '#3c943e', '#74af37'];
  for (let j = 0; j < count; j++) {
    const t = j / count,
      ang = a + j * 2.4 + 0.23 * rand(),
      u = Math.cos(ang),
      v = Math.sin(ang);
    const l = h * (1.07 - 0.7 * t) * (0.81 + 0.3 * rand()),
      w = h * (0.12 + 0.07 * rand());
    const m = [x + u * l * 0.52, y + h * (0.45 + 0.53 * t), z + v * l * 0.52];
    const p = [x + u * l, y + h * (0.15 + 0.93 * t), z + v * l];
    for (const s of [-1, 1]) {
      const e = [m[0] - v * w * s, m[1] - w * 0.6, m[2] + u * w * s],
        c = cols[(s === 1 ? 1 : 0) + (t > 0.62 ? 1 : 0)];
      tri(base, m, e, c);
      tri(m, p, e, c);
    }
  }
}

// Surfboard, rash vest, shorts, skin, hair, trim and board length in metres.
const ahangamaSwatches = [
  ['#fff0c8', '#f34e35', '#232c48', '#ad5733', '#2d202b', '#ff613a', 2.76],
  ['#ffb81e', '#1c4868', '#ff6651', '#6c362a', '#191b29', '#fff9da', 2.57],
  ['#ff613d', '#fff3d4', '#126a77', '#db8555', '#65362a', '#fff2c4', 2.49],
  ['#65efda', '#ffb627', '#353957', '#89402a', '#241f28', '#174956', 2.85],
  ['#fdfaf0', '#245287', '#f7a622', '#f2a979', '#aa5e2e', '#168da9', 2.68],
];

function makeAhangamaFigure(pose, i) {
  const [paint, vest, shorts, skin, hair, trim, length] = ahangamaSwatches[i];
  const sit = pose === 'sit',
    paddle = pose === 'paddle',
    ride = pose === 'ride',
    carry = pose === 'carry';
  // Keep the vertex list local. Once the pose has been made, each frame only
  // needs a rigid transformation of the unique points of the mesh.
  const points = [],
    faces = [],
    ids = new Map();
  function id(v) {
    if (!ids.has(v)) {
      ids.set(v, points.length);
      points.push(v);
    }
    return ids.get(v);
  }
  function T(a, b, c, col) {
    faces.push([id(a), id(b), id(c), rgb(col)]);
  }
  function Q(a, b, c, d, col) {
    T(a, b, c, col);
    T(a, c, d, col);
  }
  function cap(r, c) {
    for (let j = 2; j < r.length; j++) T(r[0], r[j - 1], r[j], c);
  }
  function strip(a, b, c) {
    for (let j = 0; j < a.length; j++) {
      let k = (j + 1) % a.length;
      Q(a[j], a[k], b[k], b[j], c);
    }
  }
  function oval(m, w, h, d, c) {
    const f = ([x, y, z]) => [m[0] + x * w, m[1] + y * h, m[2] + z * d];
    for (const [a, b, e] of ico[0]) T(f(a), f(b), f(e), c);
  }

  if (pose !== 'walk') {
    // A pinched tail, full middle rails, curved nose and a pair of deck bands.
    const board = (u, v, w) => (carry ? [u * length * 0.5, 1.005 - w, 0.291 + v] : [u * length * 0.5, v, w]);
    const sections = [
      [-1, 0.089, 0.129],
      [-0.83, 0.202, 0.093],
      [-0.46, 0.298, 0.081],
      [0.23, 0.316, 0.081],
      [0.57, 0.276, 0.104],
      [0.83, 0.186, 0.16],
      [0.964, 0.088, 0.213],
      [1, 0.013, 0.234],
    ];
    let last;
    for (const [u, w, y] of sections) {
      const f = board(u, y, -w),
        g = board(u, y, w);
      const row = [f, g, board(u, y - 0.107, w * 0.93), board(u, y - 0.107, -w * 0.93)];
      if (last) strip(last, row, paint);
      else cap(row, paint);
      last = row;
    }
    cap(last, paint);
    for (const [a, b, w, v, h, k] of [
      [-0.83, -0.75, 0.202, 0.221, 0.093, 0.09],
      [0.57, 0.685, 0.276, 0.236, 0.104, 0.129],
      [0.722, 0.768, 0.223, 0.207, 0.137, 0.147],
    ]) {
      Q(board(a, h + 0.006, -w), board(a, h + 0.006, w), board(b, k + 0.006, v), board(b, k + 0.006, -v), trim);
    }
    if (carry) {
      for (const s of [-1, 1])
        T(
          board(-0.79, -0.014, s * 0.103),
          board(-0.65, -0.014, s * 0.103),
          board(-0.826, -0.169, s * 0.119),
          '#193f50'
        );
    }
  }

  // Local joint positions, feet and hands are connected by tapered rings.
  let hip, shoulder, head;
  if (sit) {
    hip = [-0.124, 0.223, 0];
    shoulder = [-0.045, 0.782, 0];
    head = [0.041, 1.027, 0];
  } else if (paddle) {
    hip = [-0.177, 0.216, 0];
    shoulder = [0.344, 0.386, 0];
    head = [0.568, 0.504, 0];
  } else if (ride) {
    hip = [-0.107, 0.738, -0.068];
    shoulder = [0.119, 1.226, 0.074];
    head = [0.245, 1.447, 0.086];
  } else {
    hip = [0, 0.948, 0];
    shoulder = [0.034, 1.53, 0];
    head = [0.065, 1.776, 0];
  }
  const up = unit(sub(shoulder, hip));
  const front = unit(cross(up, ride ? [1, 0, 0] : [0, 0, 1]));
  const lateral = unit(cross(front, up));
  const ring = (m, axis, side, w, d, n = 6) =>
    Array.from({ length: n }, (_, j) => {
      const a = (2 * Math.PI * j) / n;
      return add(m, add(scale(axis, d * Math.cos(a)), scale(side, w * Math.sin(a))));
    });
  const body = (m, w, d) => ring(m, front, lateral, w, d);
  let row = body(add(hip, scale(up, -0.096)), 0.194, 0.118);
  cap(row, shorts);
  for (const [m, w, d, col] of [
    [blend(hip, shoulder, 0.122), 0.226, 0.147, shorts],
    [blend(hip, shoulder, 0.816), 0.281, 0.163, vest],
    [add(shoulder, scale(up, 0.041)), 0.236, 0.11, vest],
    [blend(shoulder, head, 0.296), 0.098, 0.088, vest],
    [blend(shoulder, head, 0.636), 0.094, 0.09, skin],
  ]) {
    let next = body(m, w, d);
    strip(row, next, col);
    row = next;
  }
  oval(head, 0.146, 0.173, 0.147, skin);
  oval(add(head, [-0.031, 0.083, 0]), 0.157, 0.134, 0.159, hair);
  if (i === 1 || i === 3) oval(add(head, [-0.138, 0.144, 0]), 0.086, 0.092, 0.084, hair);
  // A tiny nose gives the face direction even at a distance.
  T(add(head, [0.116, 0.038, 0]), add(head, [0.168, -0.016, 0]), add(head, [0.119, -0.039, 0.034]), skin);
  T(add(head, [0.116, 0.038, 0]), add(head, [0.168, -0.016, 0]), add(head, [0.119, -0.039, -0.034]), skin);

  function limb(a, b, c, d, leg) {
    const v = unit(sub(b, a)),
      w = unit(sub(c, b)),
      u = unit(sub(d, c));
    const side = unit(cross(v, w));
    const sweep = (m, dir, r, depth = r) => ring(m, unit(cross(side, dir)), side, r, depth, 4);
    const r = sweep(a, v, leg ? 0.136 : 0.095);
    cap(r, leg ? shorts : vest);
    const seam = sweep(blend(a, b, leg ? 0.64 : 0.43), v, leg ? 0.114 : 0.082);
    const elbow = sweep(b, unit(add(v, w)), leg ? 0.093 : 0.064);
    const wrist = sweep(c, unit(add(w, u)), leg ? 0.064 : 0.043, leg ? 0.076 : 0.058);
    const tip = sweep(d, u, leg ? 0.061 : 0.043, leg ? 0.037 : 0.029);
    strip(r, seam, leg ? shorts : vest);
    strip(seam, elbow, skin);
    strip(elbow, wrist, skin);
    strip(wrist, tip, skin);
    cap(tip, skin);
  }
  for (const s of [-1, 1]) {
    let knee, ankle, toe, elbow, wrist, fingers;
    if (sit) {
      knee = [0.209, 0.027, s * 0.382];
      ankle = [0.032, -0.431, s * 0.402];
      toe = [0.157, -0.56, s * 0.416];
      elbow = [0.128, 0.492, s * 0.319];
      wrist = [0.369, 0.169, s * 0.23];
      fingers = [0.456, 0.093, s * 0.221];
    } else if (paddle) {
      knee = [-0.658, 0.187, s * 0.132];
      ankle = [-1.071, s > 0 ? 0.317 : 0.183, s * 0.164];
      toe = [-1.265, s > 0 ? 0.287 : 0.111, s * 0.199];
      if (s > 0) {
        elbow = [0.632, 0.259, 0.414];
        wrist = [0.902, 0.108, 0.379];
        fingers = [1.038, 0.017, 0.378];
      } else {
        elbow = [0.101, 0.152, -0.441];
        wrist = [-0.162, -0.087, -0.459];
        fingers = [-0.286, -0.16, -0.434];
      }
    } else if (ride) {
      knee = s > 0 ? [0.461, 0.529, 0.201] : [-0.186, 0.437, 0.248];
      ankle = s > 0 ? [0.404, 0.143, -0.016] : [-0.566, 0.143, -0.051];
      toe = add(ankle, [s > 0 ? 0.097 : 0.022, -0.021, 0.18]);
      if (s > 0) {
        elbow = [0.695, 1.226, 0.186];
        wrist = [0.992, 1.134, 0.071];
        fingers = [1.115, 1.095, 0.023];
      } else {
        elbow = [-0.472, 1.141, -0.036];
        wrist = [-0.752, 1.075, 0.079];
        fingers = [-0.883, 1.078, 0.104];
      }
    } else {
      knee = s > 0 ? [0.224, 0.521, 0.118] : [-0.079, 0.485, -0.118];
      ankle = s > 0 ? [0.244, 0.063, 0.133] : [-0.338, 0.109, -0.13];
      toe = s > 0 ? [0.445, 0.042, 0.132] : [-0.151, 0.042, -0.13];
      if (carry && s > 0) {
        elbow = [0.024, 1.242, 0.496];
        wrist = [0.067, 0.868, 0.459];
        fingers = [0.083, 0.717, 0.343];
      } else {
        elbow = [-0.125 * s, 1.163, s * 0.267];
        wrist = [-0.202 * s, 0.868, s * 0.253];
        fingers = [-0.249 * s, 0.728, s * 0.223];
      }
    }
    limb(add(hip, scale(lateral, s * 0.108)), knee, ankle, toe, true);
    limb(add(shoulder, scale(lateral, s * 0.199)), elbow, wrist, fingers, false);
  }
  for (const [a, b, c, color] of faces) tri(points[a], points[b], points[c], color);
}

// At a distance each roof or canopy covers just a few pixels. Preserve
// the same silhouette and palette without tessellating window frames.
function distant(kind, variant) {
  if (kind === 'palm' || kind === 'tree') {
    const y = kind === 'palm' ? 12.4 : 7.1,
      r = kind === 'palm' ? 4.06 : 5.35,
      h = kind === 'palm' ? 2.31 : 4.15;
    const c = ['#36804c', '#71aa3e', '#277754', '#61a257'][variant % 4];
    const top = [0, y + h, 0],
      bottom = [0, y - h * 0.8, 0];
    const vertices = [
      [-r, y, 0],
      [0, y + 1, -r],
      [r, y, 0],
      [0.5, y - 1, r],
    ];
    for (let i = 0; i < 4; i++) {
      const a = vertices[i],
        b = vertices[(i + 1) % 4];
      tri(a, b, top, c);
      tri(a, b, bottom, c);
    }
    tri([-0.68, 0, 0], [0.68, 0, 0], [0, y, 0], '#81513c');
    return;
  }
  const clay = ['#dd6938', '#cd5633', '#e9794a', '#c75639', '#58aaa5', '#dc6435'];
  const wall = variant === 3 ? '#e7c49b' : '#f9e3be';
  const y = kind === 'flat' ? 6.62 : 3.34,
    w = 5.39,
    d = 4.18;
  const roof = kind === 'flat' ? '#ffeed3' : clay[variant % 6];
  const a = [-w, y, d],
    b = [w, y, d],
    c = [w, y, -d],
    e = [-w, y, -d];
  const l = [-1.6, y + 1.86, 0],
    r = [1.6, y + 1.86, 0];
  const low = p => [p[0], -2, p[2]];
  if (kind === 'flat') quad(a, b, c, e, roof);
  else {
    quad(a, b, r, l, roof);
    quad(c, e, l, r, roof);
    tri(a, e, l, roof);
    tri(b, c, r, roof);
  }
  for (const [u, v] of [
    [a, b],
    [b, c],
    [c, e],
    [e, a],
  ])
    quad(u, v, low(v), low(u), wall);
}

function granite() {
  const tint = pick(['#655851', '#75645a', '#5a5050', '#595454', '#8a7563', '#504850']);
  for (const triad of ico[0]) {
    const pts = triad.map(([x, y, z]) => [x - 0.17 * y, y - 0.19 * z + 0.11 * x, z + 0.09 * x]);
    const k = 0.95 + rand() * 0.1;
    tri(
      ...pts,
      rgb(tint).map(c => c * k)
    );
  }
}

function train() {
  const cream = '#f9ebce',
    blue = '#1e91ad',
    brass = '#e3b364';
  box(0, 1.98, 0, 15, 2.77, 2.91, blue);
  box(0, 3.35, 0, 15.08, 0.32, 3.01, cream);
  box(0, 1.71, 0, 15.02, 0.16, 2.94, cream);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const x = (i - 4) * 1.36;
      box(x, 2.44, s * 1.46, 1.16, 0.94, 0.04, cream);
      box(x, 2.44, s * 1.49, 1.07, 0.85, 0.05, '#224157');
      box(x, 2.45, s * 1.52, 1.07, 0.052, 0.04, brass);
    }
    for (const x of [-6.65, 6.65]) {
      box(x, 1.88, s * 1.46, 0.99, 2.49, 0.072, '#215976');
      box(x, 2.38, s * 1.51, 0.85, 0.95, 0.05, '#1c344b');
      box(x, 0.62, s * 1.51, 0.92, 0.16, 0.29, '#474749');
      for (const d of [-0.54, 0.54]) box(x + d, 1.81, s * 1.55, 0.026, 1.72, 0.1, brass);
    }
    for (const x of [-5.3, 5.3]) box(x, 0.36, s * 0.86, 2.93, 0.62, 0.49, '#3b3d45');
    box(s * 7.5, 2.46, 0, 0.03, 0.92, 2.41, '#243b4f');
  }
  for (const x of [-4.6, -2.3, 0, 2.3, 4.6]) box(x, 3.55, 0, 0.75, 0.22, 1.27, '#c4c6bc');
}

function lifeguard() {
  const blue = '#28a49e',
    white = '#fff4dd';
  for (let i = -1; i <= 1; i += 2)
    for (let j = -1; j <= 1; j += 2) {
      beam([i * 1.33, -0.28, j * 1.06], [i * 1.08, 2, j * 0.81], 0.108, white);
      beam([i * 1.33, 0.16, j * 1.06], [-i * 1.08, 1.87, j * 0.81], 0.051, white);
    }
  box(0, 1.95, 0, 3.31, 0.23, 2.81, white);
  box(0, 2.6, -0.26, 2.29, 1.22, 1.73, blue);
  for (const i of [-1, 1])
    for (const j of [-1, 1]) box(i * 1.06, 3.67, j * 0.78 - 0.26, 0.14, 1.19, 0.14, white);
  box(0, 4.19, -0.23, 2.82, 0.18, 2.22, white);
  box(0, 3.66, -1.08, 2.01, 0.92, 0.05, '#215069');
  beam([1.12, 3, 0], [1.12, 5.72, 0], 0.036, white, 4);
  quad([1.12, 5.1, 0], [1.84, 5.04, 0.07], [1.84, 5.57, 0.07], [1.12, 5.66, 0], '#f2b830');
}

const umbrellas = ['#ffbb15', '#1dbca3', '#fb6145', '#eed98c'];
const scooters = ['#068970', '#c73323', '#1591a3', '#fe9236', '#162646'];
const meshes = new Map();

export function prefab(kind, variant = 0, detail = 1) {
  const key = kind + '_' + variant + '_' + detail;
  if (meshes.has(key)) return meshes.get(key);
  seed = (17317 + variant * 4717) >>> 0;
  cursor = 0;
  if (detail === -1) distant(kind, variant);
  else
    switch (kind) {
      case 'palm':
        palm(0, -0.17, 0, 13, detail);
        break;
      case 'tree':
        leafy(0, -0.21, 0, 11, detail);
        break;
      case 'bush':
        bush(0, 0, 0, 1.65, 2);
        break;
      case 'rock':
        granite();
        break;
      case 'villa':
      case 'boards':
      case 'home':
      case 'flat':
        architecture(kind, seed, detail);
        break;
      case 'parasol':
        parasol(0, 0, 0, umbrellas[variant % umbrellas.length]);
        break;
      case 'boat':
        outrigger(0, 0, 0);
        break;
      case 'bus':
        bus(0, 0, 0);
        break;
      case 'train':
        train();
        break;
      case 'tuk':
        tuk(0, 0, 0, 1, scooters[variant % scooters.length]);
        break;
      case 'tower':
        lifeguard();
        break;
      case 'walk':
      case 'carry':
      case 'sit':
      case 'paddle':
      case 'ride': {
        makeAhangamaFigure(kind, variant % 5);
        // The unscaled standing mesh (including hair) is ~1.99 m.
        const k = RIDER_HEIGHT / 1.99;
        for (let i = 0; i < cursor; i += 6) for (let j = 0; j < 3; j++) buf[i + j] *= k;
        break;
      }
      default:
        throw new Error('Unknown geometry ' + kind);
    }
  const geo = new T.BufferGeometry();
  const data = new T.InterleavedBuffer(buf.slice(0, cursor), 6);
  geo.setAttribute('position', new T.InterleavedBufferAttribute(data, 3, 0));
  geo.setAttribute('color', new T.InterleavedBufferAttribute(data, 3, 3));
  geo.computeBoundingSphere();
  meshes.set(key, geo);
  return geo;
}
