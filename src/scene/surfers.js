import * as T from '../../vendor/three/three.module.min.js';
import { RIDER_HEIGHT } from '../break.js';
import { clamp, smooth } from '../geo.js';
import { axisFor, localSurface, crestBend, waveCycle } from './ocean.js';
import { randomSeed } from './common.js';
import { paintedMaterial } from './light.js';
import { prefab } from './prefabs.js';

// One world unit is a metre. Leg length is independent of crouch. Derive
// the top of the head so that the sole-to-crown height is exactly 1.75 m.
const ankle = 0.057,
  segment = 0.438,
  hip = 0.03;
export const BODY = Object.freeze({
  ankle,
  segment,
  hip,
  headTop: RIDER_HEIGHT - (ankle + 2 * segment - hip),
});

const v = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const UP = v(0, 1, 0);
const sphere = new T.SphereGeometry(1, 10, 7);
const tube = new T.CylinderGeometry(0.8, 1, 1, 9);
const mats = new Map();
function material(color) {
  if (!mats.has(color)) mats.set(color, new T.MeshStandardMaterial({ color, roughness: 0.72 }));
  return mats.get(color);
}
function solid(root, g, color) {
  const mesh = new T.Mesh(g, material(color));
  root.add(mesh);
  return mesh;
}
function oval(root, color, x, y, z, w, h, d) {
  const m = solid(root, sphere, color);
  m.position.set(x, y, z);
  m.scale.set(w, h, d);
  return m;
}
function limb(root, color, thickness) {
  const m = solid(root, tube, color);
  const direction = v();
  return (a, b) => {
    direction.subVectors(b, a);
    m.position.copy(a).lerp(b, 0.5);
    m.scale.set(thickness, direction.length(), thickness);
    m.quaternion.setFromUnitVectors(UP, direction.normalize());
  };
}

function boardGeometry() {
  const p = [],
    indices = [];
  const sides = 12,
    steps = 34;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps,
      x = (u - 0.5) * 1.98;
    const r = 0.238 * Math.sqrt(Math.max(0.003, 1 - (2 * u - 1) ** 2)) * (1.12 - 0.29 * u);
    for (let j = 0; j < sides; j++) {
      const a = (j * Math.PI * 2) / sides;
      const rocker = 0.104 * u ** 5 + 0.032 * (1 - u) ** 5;
      p.push(x, rocker + 0.039 * Math.sin(a), Math.cos(a) * r);
      if (!i) continue;
      const k = i * sides + j,
        b = i * sides + ((j + 1) % sides);
      indices.push(k - sides, k, b, b, b - sides, k - sides);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

const deck = boardGeometry();
const outfits = [
  [0xb96032, 0xfb5e2a, 0x132537, 0xffefb5, 0x271a14],
  [0x9c4d29, 0x103347, 0x1cc4b8, 0xff8a26, 0x1a1614],
  [0xcf8058, 0xffce36, 0x133352, 0xfafdfb, 0x604126],
  [0x944927, 0x026d82, 0x152436, 0xffcf45, 0x181216],
];

// Skeleton dimensions in metres. In the neutral stance the scalp reaches
// 1.75 m above the deck. Bent knees and a lean reduce the visible height.
function surfer(index) {
  const [skin, shirt, shorts, board, hair] = outfits[index % outfits.length];
  const root = new T.Group();
  const deckMesh = solid(root, deck, board);
  deckMesh.material.side = T.DoubleSide;
  oval(root, 0x132834, -0.54, 0.038, 0, 0.26, 0.011, 0.158);
  oval(root, 0xff6327, 0.59, 0.049, 0, 0.158, 0.012, 0.057);
  for (const x of [0.63, 0.71]) {
    const band = solid(root, new T.BoxGeometry(0.044, 0.014, 0.292), shorts);
    band.position.set(x, 0.04 + 0.104 * ((x + 0.99) / 1.98) ** 5, 0);
    band.rotation.z = 0.14;
  }
  for (const z of [-0.088, 0.088]) oval(root, 0x263e47, -0.704, -0.069, z, 0.079, 0.094, 0.008);
  const torso = new T.Group();
  root.add(torso);
  oval(torso, shorts, 0, 0.04, 0, 0.165, 0.141, 0.129);
  oval(torso, shirt, 0.015, 0.228, 0, 0.166, 0.237, 0.115);
  oval(torso, shirt, 0.012, 0.385, 0, 0.222, 0.18, 0.141);
  oval(torso, skin, 0.034, 0.534, 0, 0.073, 0.101, 0.073);
  const head = new T.Group();
  torso.add(head);
  const top = BODY.headTop;
  head.position.set(0.069, top - 0.137, -0.006);
  oval(head, skin, 0, -0.013, 0, 0.102, 0.127, 0.1);
  oval(head, hair, -0.014, 0.057, 0, 0.113, 0.08, 0.105);
  oval(head, hair, -0.074, 0.003, 0, 0.042, 0.093, 0.092);
  oval(head, skin, 0.092, -0.014, 0, 0.023, 0.023, 0.02);
  for (const z of [-1, 1]) {
    oval(head, skin, -0.02, -0.018, 0.097 * z, 0.021, 0.027, 0.014);
    oval(head, 0x301f1b, 0.082, 0.007, 0.048 * z, 0.009, 0.009, 0.009);
  }
  const limbs = [-1, 1].map(s => ({
    s,
    upper: limb(root, shorts, 0.105),
    knee: oval(root, skin, 0, 0, 0, 0.074, 0.071, 0.073),
    shin: limb(root, skin, 0.066),
    ankle: oval(root, skin, 0, 0, 0, 0.057, BODY.ankle, 0.125),
    shoulder: oval(root, shirt, 0, 0, 0, 0.084, 0.093, 0.093),
    arm: limb(root, shirt, 0.069),
    forearm: limb(root, skin, 0.051),
    hand: oval(root, skin, 0, 0, 0, 0.057, 0.032, 0.049),
  }));
  function pose(t, turn, side, crouch) {
    const hips = 0.715 - crouch * 0.1 + Math.sin(t * 2.15) * 0.042;
    torso.position.set(-0.06, hips + 0.035, 0.02 * turn);
    torso.rotation.set(
      -0.19 * side + 0.137 * turn,
      0.31 * side,
      -0.28 - 0.11 * crouch - 0.055 * Math.sin(t * 2.14)
    );
    head.rotation.set(0.08 * side, -0.37 * side, 0.23 + 0.06 * turn);
    torso.updateMatrix();
    for (const l of limbs) {
      const s = l.s;
      const hip = v(0.114 * s, BODY.hip, 0).applyMatrix4(torso.matrix);
      const foot = v(s * 0.326 - 0.112, 0.09, 0.028 * s);
      l.ankle.position.copy(foot);
      l.ankle.rotation.y = side * (s > 0 ? -0.59 : 0.04);
      // Two links of fixed length. Project the requested bend direction
      // onto the plane perpendicular to the hip-to-ankle vector.
      const ax = v().subVectors(foot, hip),
        len = ax.length();
      ax.normalize();
      const fwd = v(0.64 + s * 0.15, 0, -side * 0.91);
      fwd.addScaledVector(ax, -fwd.dot(ax)).normalize();
      const knee = v()
        .lerpVectors(hip, foot, 0.5)
        .addScaledVector(fwd, Math.sqrt(Math.max(0.003, BODY.segment ** 2 - len ** 2 / 4)));
      l.knee.position.copy(knee);
      l.upper(hip, knee);
      l.shin(knee, foot);
      const shoulder = v(0.173 * s, 0.438, -0.04).applyMatrix4(torso.matrix);
      const elbow = shoulder.clone().add(
        v(0.72 * s, -0.65 + 0.28 * s * turn, -0.27 * side)
          .normalize()
          .multiplyScalar(0.303)
      );
      const wrist = elbow.clone().add(
        v(0.66 * s, -0.54 + turn * 0.35 * s, side * (s < 0 ? 0.03 : -0.47))
          .normalize()
          .multiplyScalar(0.289)
      );
      l.shoulder.position.copy(shoulder);
      l.arm(shoulder, elbow);
      l.forearm(elbow, wrist);
      l.hand.position.copy(wrist);
    }
  }
  return { root, pose };
}

function sprayCloud(seed) {
  const rng = randomSeed(seed),
    count = 150;
  const g = new T.BufferGeometry(),
    p = new Float32Array(count * 3);
  const path = Array.from({ length: count }, () => [rng(), rng(), rng(), rng()]);
  g.setAttribute('position', new T.BufferAttribute(p, 3).setUsage(T.DynamicDrawUsage));
  const points = new T.Points(
    g,
    new T.PointsMaterial({ color: 0xe6ffff, size: 0.039, transparent: true, opacity: 0.74, depthWrite: false })
  );
  points.frustumCulled = false;
  function move(t, power) {
    path.forEach(([a, b, c, d], j) => {
      const u = (t * (1.4 + 0.5 * d) + a) % 1;
      const k = u * 0.63;
      p[j * 3] = -0.5 - k * (2.5 + 4 * b);
      p[j * 3 + 1] = k * (1.7 + power * 2.4 * c) - 4.905 * k * k + 0.026;
      p[j * 3 + 2] = (d - 0.37) * (0.44 + k * 1.9);
    });
    g.attributes.position.needsUpdate = true;
  }
  return { points, move };
}

export function lineUp(uniforms) {
  const root = new T.Group();
  const dayLight = new T.HemisphereLight(0xfff8ea, 0x82bdcc, 1.52);
  const sunLight = new T.DirectionalLight(0xfff0d7, 2.4);
  root.add(dayLight, sunLight);
  const riders = Array.from({ length: 8 }, (_, j) => {
    const actor = surfer(j),
      spray = sprayCloud(5782 + j * 237);
    actor.root.add(spray.points);
    root.add(actor.root);
    return { ...actor, spray };
  });
  const pigment = paintedMaterial(uniforms);
  const waiting = Array.from({ length: 16 }, (_, i) => {
    const mesh = new T.Mesh(prefab(i % 3 === 1 ? 'paddle' : 'sit', i % 5), pigment);
    root.add(mesh);
    return mesh;
  });
  const eye = v(),
    next = v(),
    otherTrail = new T.Vector4();
  const handover = { eye, next, fade: 0, otherTrail };
  const companions = Array.from({ length: 3 }, (_, i) => {
    const mesh = new T.Mesh(prefab('ride', i + 1), pigment);
    root.add(mesh);
    return mesh;
  });
  // Offset from the active shoulder. Gaps follow the size of the line-up.
  const positions = [
    [14, -5],
    [18, -8],
    [11, -10],
    [23, -5],
    [29, -13],
    [9, -4],
    [-17, 9],
    [-8, 4],
    [-12, 8],
    [-14, 15],
    [-25, 12],
    [-24, 22],
    [39, 9],
    [42, 4],
    [33, 8],
    [36, 14],
  ];
  function wait(w, n, t, side, count) {
    const scale = clamp(w.width / 161, 0.62, 1.04);
    waiting.forEach((mesh, i) => {
      mesh.visible = i < count;
      if (!mesh.visible) return;
      const [u, h] = positions[i];
      // Keep the take-off corridor free on both left and right breaks.
      const x = -side * (u * scale - 0.55 * Math.sin(0.53 * t + i)),
        z = h * scale + 0.57 * Math.cos(0.62 * t + i);
      const y = localSurface(w, x, z, t);
      mesh.position.set(w.x + x * n.z + z * n.x, y + 0.028, w.z - x * n.x + z * n.z);
      const dx = localSurface(w, x + 0.5, z, t) - localSurface(w, x - 0.5, z, t);
      const dz = localSurface(w, x, z + 0.5, t) - localSurface(w, x, z - 0.5, t);
      const tilt = v(-dx * n.z - dz * n.x, 1, dx * n.x - dz * n.z).normalize();
      mesh.quaternion.setFromUnitVectors(UP, tilt);
      const heading = i % 3 === 1 ? -1.38 : -1.64 + 0.84 * Math.cos(21.3 * i + 0.113 * t);
      mesh.rotateY(heading + Math.atan2(n.x, n.z));
    });
  }
  function update(w, t, range, enabled, terrain) {
    const active = enabled && w?.surfers > 0;
    root.visible = active && range < 470;
    uniforms.trail.value.w = 0;
    handover.fade = 0;
    eye.set(0, 0, 0);
    next.set(0, 0, 0);
    otherTrail.w = 0;
    if (!root.visible) return handover;
    dayLight.intensity = uniforms.day.value * 1.74 + 0.45;
    sunLight.intensity = uniforms.day.value * 2.5;
    sunLight.position.copy(uniforms.sun.value).multiplyScalar(15);
    const n = axisFor(w.from);
    const cycle = waveCycle(w, t);
    const k = Math.floor(cycle),
      f = cycle - k;
    // Hand over to the next swell in a short dissolve. Both cameras
    // use a real moving rider, avoiding an abrupt 30–60 m reverse flight.
    handover.fade = w.surfers > 1 ? smooth(0.444, 0.556, f) : Number(f >= 0.5);
    const side = w.side === 'right' ? 1 : -1;
    const count = w.surfers;
    wait(w, n, t, side, Math.min(16, 3 * count + 1));
    for (const rider of riders) rider.root.visible = false;
    for (const companion of companions) companion.visible = false;
    for (let wave = k - 1; wave <= k + 2; wave++) {
      const phase = cycle - wave;
      if (Math.abs(phase) > 1.24) continue;
      if (count === 1 && wave !== (f < 0.5 ? k : k + 1)) continue;
      if ((wave === k - 1 && count < 3) || (wave === k + 2 && count < 4)) continue;
      const rider = riders[(wave + 8) % 8];
      rider.root.visible = true;
      const length = clamp(w.speed * 1.01, 2.5, 5.75) * w.period;
      const turn = Math.sin(phase * 7.7 + wave * 0.7);
      const x = side * phase * length;
      const z = -(phase + crestBend(x) + 0.058 + 0.016 * turn) * w.length;
      const y = localSurface(w, x, z, t);
      const tx = side * 0.82,
        tz = -0.56 + 0.21 * turn;
      const px = x * n.z + z * n.x,
        pz = -x * n.x + z * n.z;
      const angle = Math.atan2(tx * n.x - tz * n.z, tx * n.z + tz * n.x);
      rider.root.position.set(px + w.x, 0.021 + y, pz + w.z);
      if (terrain.distance(px + w.x, pz + w.z) < 4) rider.root.visible = false;
      rider.spray.points.visible = range < 115;
      const slope =
        (localSurface(w, x + tx * 0.65, z + tz * 0.65, t) - localSurface(w, x - tx * 0.65, z - tz * 0.65, t)) /
        1.3;
      rider.root.rotation.set(0.115 * turn * side, angle, Math.atan(slope) * 0.87, 'YZX');
      rider.pose(t + wave, turn, side, w.steep);
      rider.spray.move(t, 1.2 * w.steep);
      if (wave === k || wave === k + 1) {
        const center = wave === k ? eye : next;
        const trail = wave === k ? uniforms.trail.value : otherTrail;
        center.set(px, 0.79 + y * 0.76, pz);
        if (rider.root.visible) trail.set(x, z, side, 1);
      }
      // A-frame peaks also have a shoulder peeling the opposite way.
      if (w.side === 'both' && count >= 3 && phase > -0.53 && phase < 0.97) {
        const actor = companions[wave % 3];
        const cx = clamp(w.width * 0.2, 31, 53) + phase * length * 0.7;
        const cz = -(phase + crestBend(cx) + 0.059 + 0.01 * turn) * w.length;
        const X = w.x + cx * n.z + cz * n.x,
          Z = w.z - cx * n.x + cz * n.z;
        actor.visible = terrain.distance(X, Z) > 4;
        actor.position.set(X, localSurface(w, cx, cz, t) + 0.028, Z);
        const heading = Math.atan2(0.82 * n.x + 0.54 * n.z, 0.82 * n.z - 0.54 * n.x);
        const slope = localSurface(w, cx + 0.41, cz - 0.27, t) - localSurface(w, cx - 0.41, cz + 0.27, t);
        actor.rotation.set(0.13 * turn, heading, Math.atan(slope), 'YZX');
      }
    }
    return handover;
  }
  return { root, update };
}
