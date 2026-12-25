import * as T from '../../../vendor/three/three.module.min.js';
import { clamp, mix, smooth, wrap } from '../../geo.js';
import { axisFor } from '../ocean.js';
import { point as v, rotation as q } from './rig.js';
import { walk, warmUp, mount, STRIDE, PLANT } from './beach.js';
import { sitUp } from './water.js';
import { ridePath } from './swell.js';

const { sin, cos, PI, atan2 } = Math;
const RUN = 6,
  RADIUS = 1.43;
const LAP = 4 * RUN + 2 * PI * RADIUS;
const PACE = 1.23,
  SHALLOW = 4.35,
  START = -SHALLOW * PACE,
  WADE = SHALLOW + 11.65,
  MOUNT = 1.68;
const BOARDING = WADE + MOUNT;
const SEATED = 12.2,
  ARC = 2 * STRIDE,
  TURN = ARC / PACE;

// Use the close-up coastal grid and the same diagonal as PlaneGeometry.
export function sandLevel(terrain, x, z) {
  const size = 2;
  const X = Math.floor(x / size) * size,
    Z = Math.floor(z / size) * size;
  const u = (x - X) / size,
    f = (z - Z) / size;
  const b = terrain.height(X + size, Z),
    c = terrain.height(X, Z + size);
  if (u + f <= 1) return terrain.height(X, Z) * (1 - u - f) + b * u + c * f;
  return terrain.height(X + size, Z + size) * (u + f - 1) + b * (1 - f) + c * (1 - u);
}

function site(terrain, x) {
  const z = terrain.coast(x);
  const yaw = -Math.atan((terrain.coast(x + 8) - terrain.coast(x - 8)) / 16);
  const c = cos(yaw),
    s = sin(yaw);
  const at = (u, d) => v(x + c * u + s * d, 0, z - s * u + c * d);
  return { x, z, yaw, at };
}

// Only the break moves with the tide. Reuse the shore search for the
// same metre of coast, keyed by the obstacle index for this terrain.
const accesses = new WeakMap();
export function accessPoint(w, terrain, clear) {
  if (!accesses.has(clear)) accesses.set(clear, new Map());
  const cached = accesses.get(clear);
  const x = Math.round(w.x);
  if (cached.has(x)) return cached.get(x);
  let best,
    cost = Infinity;
  // Some rock platforms are several hundred metres wide. Look beyond
  // the headland for dry sand and a clear way out through the shallows.
  for (let i = 0; i <= 580; i++) {
    for (const dir of [1, -1]) {
      const trial = site(terrain, x + i * dir);
      let score = i * 0.024 + Math.abs(trial.yaw) * 1.8;
      if (score >= cost) continue;
      let sand = 1,
        ridge = 0;
      for (let d = -6; d <= 23 && score < cost; d += 0.67) {
        const { x, z } = trial.at(0, d);
        if (!clear(x, z, 1.7)) score += 150;
        if (d >= 2 && terrain.distance(x, z) < 0.71 * d) score += 100;
        if (z - terrain.road(x) < 8 || z - terrain.track(x) < 5) score += 50;
        if (d < -1) sand = Math.min(sand, terrain.surface?.(x, z) ?? 1);
      }
      if (score >= cost) continue;
      const warm = trial.at(-4.3, -4.41);
      if (!clear(warm.x, warm.z, 2.1) || terrain.distance(warm.x, warm.z) > -2.85) score += 80;
      sand = Math.min(sand, terrain.surface?.(warm.x, warm.z) ?? 1);
      for (let h = -8; h <= 8 && score < cost; h++) {
        for (const lane of [-7.87, -10.73]) {
          const { x, z } = trial.at(h, lane);
          const d = terrain.distance(x, z);
          if (!clear(x, z, 1.6) || z - terrain.road(x) < 7 || z - terrain.track(x) < 4 || d > -4) score += 20;
          score += Math.abs(d - lane) * 0.011;
          sand = Math.min(sand, terrain.surface?.(x, z) ?? 1);
          // Keep the walk on the low berm, outside steep sand/rock
          // transitions interpolated across neighbouring terrain cells.
          ridge = Math.max(ridge, sandLevel(terrain, x, z) + d * 0.082 - 0.055);
        }
      }
      score += Math.max(0, 0.7 - sand) * 11 + Math.max(0, ridge - 0.045) * 8;
      if (score < cost) {
        best = trial;
        cost = score;
      }
    }
    if (cost < (i + 1) * 0.024) break;
  }
  cached.set(x, best);
  return best;
}

// Approach the peak around the shoulder rather than paddling straight
// through the riding lane. At headlands keep the bend on the seawards side.
export function planCoast(w, terrain, clear) {
  const n = axisFor(w.from);
  const side = w.side === 'right' ? 1 : -1;
  const exit = ridePath(w, 0.54 * w.period, 0, side);
  let zone = accessPoint(w, terrain, clear);
  // A long ride at high tide can end right at the usual launch. In
  // that case move along the beach beyond the run-out before paddling.
  const gate = zone.at(0, 19);
  const dx = gate.x - (w.x + exit.x * n.z + exit.z * n.x);
  const dz = gate.z - (w.z - exit.x * n.x + exit.z * n.z);
  if (Math.hypot(dx, dz) < 12) zone = accessPoint({ x: zone.x + 32 * side * n.z }, terrain, clear);
  const launch = zone.at(0, 9.5);
  const control = zone.at(0, 19);
  const along = (control.x - w.x) * n.z - (control.z - w.z) * n.x;
  // When the beach is well past the exit, approach that shoulder directly
  // instead of crossing the riding lane on the way out and back.
  const exitEdge = Math.abs(exit.x) + 8;
  const sign = along * side > Math.max(26, exitEdge - 3.5) ? side : -side;
  const shoulder = sign === side ? exitEdge : Math.abs(ridePath(w, -0.44 * w.period, 0, side).x) + 5.7;
  const margin = w.side === 'both' && sign !== side ? otherPeak(w) * 0.5 : Infinity;
  const across = sign * clamp(shoulder, 25.5, margin);
  const end = v(w.x + across * n.z + 13 * n.x, 0, w.z - across * n.x + 13 * n.z);
  const mid = control.clone().lerp(end, 0.51);
  for (let i = 0; i < 80; i++) {
    if (terrain.distance(mid.x, mid.z) > 24) break;
    mid.z += 1;
  }
  const route = new T.CatmullRomCurve3([launch, control, mid, end]);
  // Check the whole curve. A headland can extend into the approach
  // well beyond its midpoint or have outlying rocks in open water.
  const steps = Math.ceil(route.getLength() / 1.25);
  for (let k = 0; k < 18; k++) {
    let blocked = false;
    for (let j = 0; j <= steps; j++) {
      const { x, z } = route.getPoint(j / steps);
      if (terrain.distance(x, z) < 6.5 || !clear(x, z, 2.4)) {
        blocked = true;
        break;
      }
    }
    if (!blocked) break;
    mid.z += 5;
    route.needsUpdate = true;
  }
  const travel = route.getLength() / 1.32;
  const line = BOARDING + travel;
  const crowd = lineUpPlaces(w, n, route, terrain);
  return { ...zone, route, line, length: 2 * line + SEATED + TURN, crowd };
}

export function beachClock(shot, zone) {
  if (shot === 'paddle') return Math.max(BOARDING + 0.7, zone.line - 13.5);
  if (shot === 'enter') return SHALLOW - 2.7;
  return 0;
}

function shoreFrame(position, yaw, terrain) {
  position.y = sandLevel(terrain, position.x, position.z);
  const orientation = q(yaw);
  const c = cos(yaw),
    s = sin(yaw);
  function floor(x, z) {
    return sandLevel(terrain, position.x + c * x + s * z, position.z - s * x + c * z) - position.y;
  }
  return { position, orientation, floor };
}

function beachEye(frame) {
  return frame.position.clone().add(v(0, 0.851, 0));
}

// A stadium-shaped loop gives the walkers continuous, constant-speed
// returns without a backwards gait or a teleport at the end of the beach.
function lane(zone, distance) {
  const k = wrap(distance, LAP / 2);
  const arc = clamp((k - 2 * RUN) / RADIUS, 0, PI);
  const sign = wrap(distance, LAP) < LAP / 2 ? 1 : -1;
  const u = sign * (Math.min(RUN, k - RUN) + RADIUS * sin(arc));
  const d = -9.3 + sign * RADIUS * cos(arc);
  const yaw = zone.yaw + PI / 2 + arc + (sign > 0 ? 0 : PI);
  return { position: zone.at(u, d), yaw };
}

// Evaluate the path at the distance of each footprint. A planted foot
// then keeps both its world position and yaw on curved sections too.
function footprints(path, zone, distance, { position, yaw }) {
  return (x, z) => {
    const next = path(zone, distance + z);
    const dx = next.position.x - position.x + x * cos(next.yaw);
    const dz = next.position.z - position.z - x * sin(next.yaw);
    return { x: dx * cos(yaw) - dz * sin(yaw), z: dx * sin(yaw) + dz * cos(yaw), yaw: next.yaw - yaw };
  };
}

// Reconstruct each heel strike from distance, even after a camera seek.
// The same path and stride as the leg solver also cover curved sections.
export function stepBehind({ path, zone, distance, step }, index) {
  const n = Math.floor((distance * 2) / step) - index;
  const s = n % 2 === 0 ? 1 : -1;
  const { position, yaw } = path(zone, (n * 0.5 + PLANT.forward) * step);
  return {
    x: position.x + s * PLANT.width * cos(yaw),
    z: position.z - s * PLANT.width * sin(yaw),
    yaw: yaw + s * PLANT.angle,
    side: s,
    age: distance / step - n * 0.5,
  };
}

export function promenade(zone, terrain, t, carry) {
  const laps = Math.round(LAP / STRIDE) + (carry ? 1 : 0);
  const distance = 1.272 * t + (carry ? LAP * 0.51 : 2.48);
  const path = lane(zone, distance);
  const frame = shoreFrame(path.position, path.yaw, terrain);
  const at = footprints(lane, zone, distance, path);
  const track = { path: lane, zone, distance, step: LAP / laps };
  const motion = walk(distance, t, { carry, floor: frame.floor, step: track.step, at });
  return { ...frame, ...motion, track, land: true, eye: beachEye(frame) };
}

export function stretching(zone, terrain, t) {
  const frame = shoreFrame(zone.at(-4.3, -4.41), zone.yaw + 0.087, terrain);
  const pose = warmUp(t, frame.floor);
  const board = v(-1.32, frame.floor(-1.32, 0.08) + 0.082, 0.08);
  const tilt = q(0.118, Math.atan((frame.floor(-1.32, -0.8) - frame.floor(-1.32, 0.8)) / 1.6) - 0.033, PI);
  return { ...frame, pose, board, tilt, land: true, loose: true, eye: beachEye(frame) };
}

// A four-step turn on the sand joins the return leg to the next outing.
// Distance is zero on departure and -ARC on arrival. The two branches
// converge into a single straight path just before the waterline.
function approach(zone, s) {
  const radius = ARC / PI;
  if (s < 0 && s > -ARC) {
    const a = -s / radius;
    return { position: zone.at(radius * cos(a), START - radius * sin(a)), yaw: zone.yaw + a };
  }
  const back = s < 0;
  const d = START + (back ? -s - ARC : s);
  const f = clamp(1 - d / START);
  const turn = Math.atan((6 * f * (1 - f) * radius) / START);
  return {
    position: zone.at((back ? -1 : 1) * radius * (1 - smooth(0, 1, f)), d),
    yaw: zone.yaw + (back ? PI - turn : turn),
  };
}

function wading(zone, terrain, sea, t, elapsed, home, turn) {
  const k = Math.min(elapsed, WADE);
  const d = START + Math.min(k, SHALLOW) * PACE + Math.max(0, k - SHALLOW) * 0.78;
  const progress = clamp((elapsed - WADE) / MOUNT);
  const steps = home ? START - d - ARC * (1 - turn) : d - START;
  const path = approach(zone, steps);
  const { position: at, yaw: heading } = path;
  if (progress > 0) at.lerp(zone.at(0, 9.5), progress);
  const frame = shoreFrame(at, heading, terrain);
  const level = sea.sample(at.x, at.z);
  const depth = clamp(level - at.y, 0, 0.808);
  // As buoyancy takes over the feet leave the bottom. During a wave the
  // torso rises with the board instead of disappearing below the surface.
  const ground = at.y;
  at.y = Math.max(at.y, level - 0.808);
  const floor = (x, z) => frame.floor(x, z) + at.y - ground;
  const lower = smooth(4.44, 9, d);
  const footprint = d < 0.65 ? footprints(approach, zone, steps, path) : undefined;
  const start = walk(steps, t, { carry: 1, depth, lower, floor, at: footprint });
  const motion = progress > 0 ? mount(start, 1, progress, t) : start;
  const afloat = smooth(0.54, 1, progress);
  if (afloat > 0) {
    const float = at.clone();
    const rot = sea.align(float, heading, 0.048 * sin(t * 4.65), 0, 0.026);
    const delta = motion.board.clone().multiplyScalar(-afloat);
    motion.pose.pos.add(delta);
    for (const leg of motion.pose.legs) leg.ankle.add(delta);
    for (const arm of motion.pose.arms) arm.wrist.add(delta);
    motion.board.add(delta);
    at.y = mix(at.y, float.y, afloat);
    frame.orientation.slerp(rot, afloat);
  }
  const eye = at
    .clone()
    .add(v(0, mix(0.851, depth + 0.289, progress) - (depth + 0.026) * afloat, 0.034 * (1 - afloat)));
  const track = { path: approach, zone, distance: steps, step: STRIDE };
  return {
    ...frame,
    ...motion,
    track,
    land: depth < 0.18,
    wade: depth > 0.024 && progress < 0.76,
    wet: Math.max(0.61 * depth, smooth(0.21, 0.777, progress)),
    water: level - at.y,
    paddling: progress >= 0.86,
    eye,
    progress,
  };
}

export function voyage(zone, terrain, sea, t, clock) {
  const k = wrap(clock, zone.length);
  const turn = clamp(1 - (zone.length - k) / TURN);
  const home = k > zone.line + SEATED;
  const elapsed = home ? Math.max(0, zone.length - TURN - k) : k;
  if (elapsed < BOARDING) {
    return wading(zone, terrain, sea, t, elapsed, home, turn);
  }
  const swimTime = zone.line - BOARDING;
  const f = clamp((elapsed - BOARDING) / swimTime);
  const progress = f + (0.044 * sin(f * PI) * sin(t * 4.65)) / Math.max(1, swimTime);
  const position = zone.route.getPointAt(progress);
  const heading = zone.route.getTangentAt(progress);
  const yaw = atan2(heading.x, heading.z) + PI * smooth(zone.line + 2.8, zone.line + SEATED - 2, k);
  const sit =
    smooth(zone.line - 1.6, zone.line + 0.125, k) *
    (1 - smooth(zone.line + SEATED - 0.29, zone.line + SEATED + 1.42, k));
  const orientation = sea.align(
    position,
    yaw,
    0.048 * sin(t * 4.65) * (1 - sit),
    -0.076 * sit,
    0.026 - 0.041 * sit
  );
  const pose = sitUp(t, sit);
  const eye = position.clone().add(v(0, 0.263 + 0.168 * sit, 0));
  return { position, orientation, pose, eye, board: v(), tilt: q(), paddling: sit < 0.75, wet: 1 };
}

// Candidate groups on either shoulder, in wave coordinates. Reserve the
// swimming channel and the full excursion of each moving board, not only
// the centres of the boards at the start of the animation.
const groups = [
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
export const otherPeak = w => Math.max(57, w.width * 0.32);

function lineUpPlaces(w, n, route, terrain) {
  const side = w.side === 'right' ? 1 : -1;
  const crowd = [];
  const path = route.getSpacedPoints(Math.ceil(route.getLength() / 1.2)).map(p => ({
    x: (p.x - w.x) * n.z - (p.z - w.z) * n.x,
    z: (p.z - w.z) * n.z + (p.x - w.x) * n.x,
    radius: 3.71,
  }));
  // Start before the approaching paddler enters the set. The lateral
  // turn shifts the curve up to 0.021 wavelengths either way on a new set.
  for (let k = 0; k <= 74; k++) {
    const age = w.period * (k / 50 - 0.94);
    for (const peak of w.side === 'both' ? [0, otherPeak(w)] : [0]) {
      const p = ridePath(w, age, 0, peak ? 1 : side, peak);
      path.push({ x: p.x, z: p.z, radius: 4.2 + 0.044 * w.length });
    }
  }
  for (const [i, [a, b]] of groups.entries()) {
    const moving = i % 3 === 1;
    const radius = moving ? 3.57 : 0.72;
    for (let k = 0; k < 950; ++k) {
      // A low-discrepancy spiral gives stable positions without random
      // retries every frame when a swimmer enters or leaves the line-up.
      const offset = 1.28 * Math.sqrt(k),
        angle = 2.39996323 * k;
      const x = -side * a + offset * cos(angle),
        z = b + offset * sin(angle);
      const near = p => (x - p.x) ** 2 + (z - p.z) ** 2 < (radius + p.radius) ** 2;
      if (crowd.some(near) || path.some(near)) continue;
      if (terrain.distance(w.x + x * n.z + z * n.x, w.z - x * n.x + z * n.z) < radius + 7) continue;
      crowd.push({ x, z, radius: radius + 2.52, moving });
      break;
    }
  }
  return crowd;
}
