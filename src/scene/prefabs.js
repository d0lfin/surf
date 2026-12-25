// Mesh designs adapted from the supplied Ahangama.html. Each function
// emits ONE local object. Geographic placement, level of detail, shadows,
// time of day and movement are handled by the scene, in metres.
import * as T from '../../vendor/three/three.module.min.js';
import { RIDER_HEIGHT } from '../break.js';

const PI = Math.PI,
  tau = 2 * PI,
  { sin, cos, sqrt, abs, hypot } = Math;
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
    P = (i, j, k) => [
      x + (i * w * c + k * d * s) * 0.5,
      y + j * h * 0.5,
      z + (k * d * c - i * w * s) * 0.5,
    ];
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
    if (last)
      for (let i = 0; i < paint.length; i++) quad(last[i], row[i], row[i + 1], last[i + 1], paint[i]);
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
    detail === 0
      ? [1.6, 0.89]
      : detail === 1
        ? [1.63, 1.08, 0.89, 0.82]
        : [1.82, 1.18, 1, 0.87, 0.79, 1.08];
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
    if (detail === 2) {
      // Separate pinnae follow the curved rib instead of a solid fan.
      const count = 18;
      for (let j = 0; j < count; j++) {
        const t = j / count,
          next = (j + 1) / count;
        const a = point(t),
          b = point(next);
        for (const side of [-1, 1]) {
          const sw = side * (0.87 + rand() * 0.43);
          const tip = point(t + 0.027, sw, 0.074 + 0.052 * rand());
          const fan = point(next, sw * 0.84, 0.058 + 0.032 * rand());
          tip[1] -= 0.28 * rand();
          const col = rgb(colors[side > 0 ? 1 : 0]).map(c => c * (0.78 + 0.24 * rand()));
          tri(a, b, tip, col);
          tri(b, tip, fan, col);
        }
      }
      continue;
    }
    const parts = 4;
    const rib = Array.from({ length: parts + 1 }, (_, j) => point(j / parts));
    for (let k = 0; k < 2; k++) {
      const s = k === 0 ? 1 : -1,
        col = colors[k];
      for (let j = 0; j < parts; j++) {
        const p = rib[j],
          q = rib[j + 1];
        const e = j === 0 ? p : point(j / parts, s, 0.091);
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

// Irregular, overlapping foliage clusters. Each surface patch has the
// same displaced corners as its neighbours and a fringe of leaf sprays.
function crown(x, y, z, rx, ry, rz, col, detail) {
  const phase = tau * rand();
  const base = rgb(col);
  const project = ([a, b, c]) => {
    const r = 0.98 + 0.128 * sin(phase + 8 * a - 5 * b * c) + 0.075 * cos(9 * c - 3 * b);
    return [x + rx * a * r, y + ry * b * r, z + rz * c * r];
  };
  for (const face of ico[detail > 1 ? 1 : 0]) {
    const pts = face.map(project);
    const tone = 0.76 + 0.24 * rand() + 0.145 * face[0][1];
    tri(...pts, scale(base, tone));
    if (!detail) continue;
    const normal = unit(add(add(face[0], face[1]), face[2]));
    const p = project(normal),
      q = blend(pts[0], pts[1], 0.46);
    const reach = 0.13 + 0.21 * rand();
    const tip = [
      p[0] + rx * normal[0] * reach,
      p[1] + ry * (normal[1] * reach - 0.127 * rand()),
      p[2] + rz * normal[2] * reach,
    ];
    const mid = blend(p, pts[2], 0.49);
    tri(q, tip, mid, scale(base, tone + 0.21));
    if (detail > 1) {
      const end = blend(tip, pts[1], -0.16);
      tri(pts[0], end, p, scale(base, tone + 0.12));
      tri(end, mid, pts[1], scale(base, tone + 0.25));
    }
  }
}

// Rounded mango, taller jackfruit and broad umbrella-shaped shade trees.
function leafy(x, y, z, h, detail = 1) {
  const palette = [
    ['#214c30', '#336131', '#528037', '#84a440'],
    ['#1e4534', '#256343', '#357543', '#62923b'],
    ['#3e5e2e', '#53712c', '#788d37', '#a0a749'],
    ['#224a34', '#2e6241', '#4b7e47', '#71944e'],
    ['#284b2e', '#3d6430', '#597a34', '#899c3d'],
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
    beam([x, y - 0.08, z], [cx, cy, cz], h * 0.025, wood, 3);
    crown(cx, cy, cz, r, ry, r * 0.93, palette[1 + Math.floor(rand() * 2)], 0);
    return;
  }
  beam([x, y - 0.31, z], [cx, cy, cz], h * 0.022, wood, detail === 2 ? 5 : 4);
  crown(cx, cy, cz, r * 0.83, ry, r * 0.76, palette[2], detail);
  const count = detail === 1 ? 4 : 7;
  for (let j = 0; j < count; j++) {
    const ang = a + (j * Math.PI * 2) / count + 0.34 * rand();
    const scale = 0.53 + 0.23 * rand(),
      bx = cx + Math.cos(ang) * r * 0.58,
      bz = cz + Math.sin(ang) * r * 0.58;
    const by = cy - (0.04 + 0.48 * rand()) * ry;
    if (detail === 2 && j % 2 === 0) beam([cx, cy - ry * 0.98, cz], [bx, by, bz], h * 0.014, wood, 3);
    crown(
      bx,
      by,
      bz,
      r * scale,
      ry * scale,
      r * scale * 0.94,
      palette[j === 0 ? 1 : Math.floor(rand() * 3)],
      detail === 2 && j % 2 === 0 ? 2 : 1
    );
  }
  if (detail === 2)
    crown(cx + r * 0.2, cy + ry * 0.51, cz + r * 0.17, r * 0.57, ry * 0.55, r * 0.57, palette[3], 2);
}

function bush(x, y, z, h, detail = 1) {
  const hue = rand(),
    a = rand() * Math.PI * 2;
  if (detail === 0 || hue < 0.37) {
    const c = ['#397f41', '#6ea937', '#287a50', '#80b340', '#579936'][Math.floor(rand() * 5)];
    crown(x, y + h * 0.38, z, h * (0.65 + 0.54 * rand()), h * 0.62, h * (0.6 + 0.3 * rand()), c, 1);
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
    const board = (u, v, w) =>
      carry ? [u * length * 0.5, 1.005 - w, 0.291 + v] : [u * length * 0.5, v, w];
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
      Q(
        board(a, h + 0.006, -w),
        board(a, h + 0.006, w),
        board(b, k + 0.006, v),
        board(b, k + 0.006, -v),
        trim
      );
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
  const c = ['#417343', '#628437', '#306746', '#578345', '#3e763c'][variant];
  if (kind === 'palm') {
    // Even at district scale keep the radial silhouette of a coconut palm.
    const tip = [0.71, 12.8, 0.3];
    for (let i = 0; i < 7; i++) {
      const a = i * 2.39,
        u = cos(a),
        v = sin(a);
      const left = [u * 2.75 - v * 1.14, 14.4, v * 2.75 + u * 1.14];
      const right = [u * 2.75 + v * 1.14, 14.4, v * 2.75 - u * 1.14];
      tri(tip, left, right, c);
      tri(left, right, [5 * u, 11 + i * 0.32, 5 * v], i % 2 ? '#749245' : c);
    }
    tri([-0.57, -0.1, 0], [0.57, -0.1, 0], tip, '#674d39');
    return;
  }
  const r = 4.36 + 0.76 * rand();
  const top = [0.94, 11.07, 0],
    bottom = [0, 3.8, 0];
  const rim = Array.from({ length: 6 }, (_, i) => [
    r * cos((i * tau) / 6),
    6.85 + 1.9 * rand(),
    0.92 * r * sin((i * tau) / 6),
  ]);
  for (let i = 0; i < 6; i++) {
    const a = rim[i],
      b = rim[(i + 1) % 6];
    tri(a, b, top, c);
    tri(a, b, bottom, '#235237');
  }
  tri([-0.62, 0, 0], [0.62, 0, 0], top, '#604533');
}

// Low, contiguous outcrops on the exposed island, distinct from the
// boulders on the engineered breakwaters. The sides meet at dark joints.
function shelf(variant) {
  const c = rgb(['#5f4437', '#614c43', '#513d39', '#564540', '#705043', '#6b4d46'][variant]);
  const rim = [
    [-0.82, -0.68],
    [-0.3, -1],
    [0.73, -0.84],
    [1, -0.28],
    [0.85, 0.45],
    [0.39, 0.9],
    [-0.64, 0.77],
    [-1, 0.32],
  ];
  const tilt = rand() * 0.39 - 0.11;
  const cap = rim.map(([x, z]) => [
    x * (0.91 + 0.18 * rand()),
    0.68 + tilt * x - 0.41 * z + 0.15 * rand(),
    z * (0.83 + 0.3 * rand()),
  ]);
  const cut = cap.map(([x, y, z]) => [x * 1.05, y - 0.25 - 0.34 * rand(), z * 1.03]);
  for (let i = 0; i < rim.length; i++) {
    const j = (i + 1) % rim.length;
    tri([0, 0.83, 0], cap[i], cap[j], c);
    quad(
      cap[i],
      cut[i],
      cut[j],
      cap[j],
      c.map(v => 0.83 * v)
    );
    const base = ([x, , z]) => [x * 0.99, -1.2, z * 0.96];
    quad(
      cut[i],
      base(cut[i]),
      base(cut[j]),
      cut[j],
      c.map(v => 0.62 * v)
    );
  }
}

function granite(detail, variant) {
  const tint = ['#635c54', '#776f5e', '#575350', '#685f58', '#716153', '#4c4946', '#817365', '#5c5851'][
    variant
  ];
  const k = 0.24 + rand() * 0.44,
    lean = (rand() - 0.5) * 0.55;
  // Deform shared vertices coherently. A flattened cap, exposed cleavage
  // planes and dark tidal footing read differently from a rounded cobble.
  function pt([x, y, z]) {
    const r = 0.98 + 0.12 * sin(7 * x + variant + 4 * y * z) + 0.094 * cos(10 * z - 3 * y);
    const top = Math.min(y, 0.57 + 0.13 * x - 0.14 * z);
    const slope = 0.1 * x - 0.17 * z;
    return [r * (x + lean * y), r * (top + (y > 0 ? k * 0.41 : 0) + slope), r * (z + 0.09 * x)];
  }
  for (const triad of ico[detail ? 1 : 0]) {
    const pts = triad.map(pt);
    const level = (pts[0][1] + pts[1][1] + pts[2][1]) / 3;
    const gain = 0.87 + 0.2 * level + 0.14 * rand();
    tri(
      ...pts,
      rgb(tint).map(c => c * gain)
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

// Both cylindrical reservoirs have a narrow shaft, flared concrete bowl
// and circular roof. Only the plan, top colour and estimated height are
// constrained by imagery. All profiles use metres before vertical scaling.
function tank(light) {
  const concrete = light ? '#dfd7c1' : '#c9c4b6';
  const cap = light ? '#c1bba8' : '#78716e';
  const band = '#938f83';
  const profile = [
    [-1, 4.5],
    [0.65, 4.5, band],
    [0.65, 3.65, concrete],
    [28, 3.65, concrete],
    [29, 4.2, band],
    [32.6, 8.3, concrete],
    [33, 8.4, band],
    [39.9, 8.3, concrete],
    [40.3, 8.6, band],
    [40.6, 8.6, concrete],
    [41.3, 2.4, cap],
    [42, 2.35, concrete],
  ];
  for (let i = 0; i < 32; i++) {
    const polar = ([y, r], j) => [r * cos((j * tau) / 32), y, r * sin((j * tau) / 32)];
    for (let j = 1; j < profile.length; j++) {
      const a = profile[j - 1],
        b = profile[j];
      quad(polar(a, i), polar(a, i + 1), polar(b, i + 1), polar(b, i), b[2]);
    }
    tri(polar(profile.at(-1), i), polar(profile.at(-1), i + 1), [0, 42, 0], cap);
  }
}

function mast() {
  const steel = '#8d8a81';
  const node = (i, j) => {
    const r = 2.82 - j * 0.193;
    return [r * cos((i * tau) / 3), 2.82 * j, r * sin((i * tau) / 3)];
  };
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 12; j++) {
      const c = j % 4 < 2 ? '#f2eadd' : '#a35942';
      beam(node(i, j), node(i, j + 1), 0.14, c);
      beam(node(i, j), node(i + 1, j + 1), 0.062, c);
      beam(node(i + 1, j), node(i, j + 1), 0.062, c);
      beam(node(i, j + 1), node(i + 1, j + 1), 0.085, steel);
    }
    for (const y of [26, 32]) {
      const a = (i * tau) / 3;
      const x = 1.53 * cos(a),
        z = 1.53 * sin(a);
      beam([0, y, 0], [x, y, z], 0.12, steel);
      box(x, y, z, 0.35, 2.4, 0.74, '#dfdfd5', -a);
    }
  }
  beam([0, 31, 0], [0, 37, 0], 0.115, steel);
}

function clockTower() {
  const stone = '#e6d6ba',
    rim = '#875447';
  // The tower shares the triangular refuge with the two turning lanes.
  const island = [
    [-3.4, 0.91],
    [-0.81, -2.61],
    [0.06, -3.04],
    [0.74, -2.81],
    [3.3, 1.14],
    [3.22, 1.65],
    [-3.05, 1.65],
    [-3.43, 1.33],
  ];
  for (let i = 0; i < island.length; i++) {
    const [x, z] = island[i],
      [a, b] = island[(i + 1) % island.length];
    tri([0, 0.164, 0], [x, 0.164, z], [a, 0.164, b], '#b8a689');
    quad([x, -0.4, z], [a, -0.4, b], [a, 0.164, b], [x, 0.164, z], '#ded2ba');
    beam([x, 0.169, z], [a, 0.169, b], 0.067, '#e1d6b8');
  }
  box(0, 0.28, 0, 2.67, 0.27, 2.67, '#9b8b73');
  box(0, 0.74, 0, 2.16, 0.71, 2.16, stone);
  box(0, 3.78, 0, 1.34, 5.48, 1.34, stone);
  box(0, 5.76, 0, 1.82, 0.19, 1.82, rim);
  box(0, 6.65, 0, 1.75, 1.66, 1.75, stone);
  box(0, 7.53, 0, 2.1, 0.17, 2.1, rim);
  for (let i = 0; i < 4; i++) {
    const a = (i * PI) / 2,
      u = cos(a),
      v = sin(a);
    const face = (r, y = 6.66, d = 0) => [u * r - v * d, y, v * r + u * d];
    beam(face(0.871), face(0.918), 0.655, '#514e42', 16);
    beam(face(0.918), face(0.93), 0.57, '#f8f3d9', 16);
    beam(face(0.944, 7.1), face(0.944), 0.044, '#2c3f40');
    beam(face(0.944, 6.54, 0.29), face(0.944), 0.05, '#2c3f40');
    tri(face(1.09, 7.61, -1.09), face(1.09, 7.61, 1.09), [0, 8.5, 0], rim);
  }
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
      case 'tank':
        tank(variant === 5);
        break;
      case 'mast':
        mast();
        break;
      case 'clock':
        clockTower();
        break;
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
        granite(detail, variant);
        break;
      case 'shelf':
        shelf(variant);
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
