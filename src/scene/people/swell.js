import { clamp, mix, smooth, wrap } from '../../geo.js';
import { axisFor, waveCycle, crestBend, shape, localSurface } from '../ocean.js';
import { point as v, rotation as q } from './rig.js';
import { paddle, ride, takeOff, exit } from './water.js';

const { sin, cos, atan2, PI } = Math;

function noise(image, x, z) {
  const { width: n, data } = image;
  x = wrap(x * n - 0.5, n);
  z = wrap(z * n - 0.5, n);
  const a = Math.floor(x),
    b = Math.floor(z);
  const row = i => mix(data[(i * n + a) * 4], data[(i * n + ((a + 1) % n)) * 4], x - a);
  return mix(row(b), row((b + 1) % n), z - b) / 255;
}

// Match ocean.js, including the regional swell between shore and the
// take-off point and the run-up where the sand meets the water.
export function surface(w, t, u, terrain) {
  const n = axisFor(w.from);
  const cycle = waveCycle(w, t);
  const approach = u.approach.value;
  const ax = mix(approach.x, n.x, 0.61),
    az = mix(approach.y, n.z, 0.61);
  const scale = 1 / (Math.hypot(ax, az) * u.deepLength.value);
  const world = (x, z) => v(w.x + x * n.z + z * n.x, 0, w.z - x * n.x + z * n.z);
  function sample(X, Z) {
    const x = (X - w.x) * n.z - (Z - w.z) * n.x;
    const z = (Z - w.z) * n.z + (X - w.x) * n.x;
    const d = terrain.distance(X, Z);
    const tight = u.spotDetail.value * (1 - smooth(82, 158, Math.hypot(x, z)));
    let height = localSurface(w, x, z, t);
    if (tight < 1) {
      const field = u.noiseMap.value.image;
      const fx =
        0.116 * noise(field, X * 0.00104, Z * 0.00104) + 0.39 * noise(field, X * 0.00039, Z * 0.00039);
      // Use the same smoothed, quantised shoreline as the water shader.
      // At the tips of the rocky headlands this differs from the nearest
      // dry point by tens of metres.
      const profile = u.breakers?.value.image;
      let shoaling = d;
      if (profile) {
        const i = clamp((X + 6144) / 8 - 0.5, 0, profile.width - 1.0001);
        const j = Math.floor(i) * 4 + 3;
        const coast = mix(profile.data[j], profile.data[j + 4], i % 1) * 3 - 393;
        const cross = Math.max(0, Z - coast);
        shoaling = mix(d, cross, 0.26 + 0.61 * smooth(32, 149, cross - d));
      }
      const refraction =
        (1 / w.length - 1 / u.deepLength.value) * 116 * (1 - Math.exp(-Math.max(0, shoaling) / 116));
      const regional =
        (X * ax + Z * az) * scale +
        cycle +
        refraction +
        fx +
        0.071 * sin(0.029 * X) +
        0.051 * sin(0.049 * X + 0.015 * Z + cycle * 0.32);
      const swell = shape(regional, w.steep) + 0.073 * sin(0.143 * X + 0.097 * Z + cycle * 8.01);
      height = mix(swell * w.height, height, tight);
    }
    const swash = 0.121 * sin(0.42 * X + cycle * 2 * PI) + 0.108 * cos(0.163 * X + t) + 0.07 * sin(Z + t);
    return mix(swash, height, smooth(0, 9, d));
  }
  function align(at, yaw, bank = 0, pitch = 0, lift = 0.014) {
    const dx = 0.52 * sin(yaw),
      dz = 0.52 * cos(yaw);
    const rise = sample(at.x + dx, at.z + dz) - sample(at.x - dx, at.z - dz);
    const cross = sample(at.x + dz, at.z - dx) - sample(at.x - dz, at.z + dx);
    at.y = sample(at.x, at.z) + lift;
    return q(yaw, pitch - 0.91 * Math.atan(rise / 1.04), bank + 0.78 * Math.atan(cross / 1.04));
  }
  return { world, sample, align, n, cycle };
}

export function timing(w) {
  const duration = clamp(0.93 + 0.15 * (1 - w.steep), 0.88, 1.08);
  const start = -0.304 * w.period;
  const release = 0.474 * w.period - Math.min(1.86, 0.19 * w.period);
  return { start, duration, release };
}

export const shoreShot = name => ['walk', 'warm', 'enter', 'paddle'].includes(name);
export function shotPhase(w, shot, cycle) {
  const { start, duration, release } = timing(w);
  let wave = Math.round(cycle);
  if (shot === 'fall' || shot === 'jump') {
    if ((wave % 2 === 0) !== (shot === 'fall')) wave++;
    return wave + Math.max(start + duration, release - 2.15) / w.period;
  }
  return wave + (shot === 'rise' ? start - 0.77 : start + duration + 0.17) / w.period;
}

// The board paddles slowly until the crest catches it. Integrate the speed
// change analytically to keep the track differentiable at take-off. After
// release the board coasts a short distance and loses speed to drag.
export function ridePath(w, age, wave, side, across = 0) {
  const { start, release } = timing(w);
  const tau = age > release ? release + 0.538 * (1 - Math.exp((release - age) / 0.538)) : age;
  const slow = 0.5 * (start - tau + Math.hypot(start - tau, 0.566));
  const pulse = tau * 2.08 + wave * 0.771 + across * 0.16;
  const speed = clamp(w.speed * 1.21, 3.04, 6.32);
  // Paddle diagonally towards the beach at about 1.4 m/s. Carving starts
  // only once the wave accelerates the rider, otherwise the sinusoidal
  // part of the track can briefly reverse a slow board.
  const u = clamp((tau - start + 0.17) / 1.24);
  const carving = u * u * u * (10 + u * (6 * u - 15));
  const x = across + side * (speed * tau + (speed - 0.44) * slow + 0.375 * sin(pulse - 0.38) * carving);
  const phase = (tau + (1 - 1.31 / w.speed) * slow) / w.period;
  const z = -(phase + crestBend(x) + 0.049 + 0.021 * cos(pulse) * carving) * w.length;
  return { x, z };
}

// Use the across-board component of the path acceleration to load the
// inside rail. The rider's eyes already aim at the next half-second of the
// line. Symmetric samples make the result independent of the frame rate.
export function carve(w, age, wave, side, across = 0) {
  const sample = dt => ridePath(w, age + dt, wave, side, across);
  const dt = 0.153,
    before = sample(-dt),
    after = sample(dt);
  const { x, z } = sample(0);
  const heading = atan2(after.x - before.x, after.z - before.z);
  const ax = (after.x + before.x - 2 * x) / (dt * dt);
  const az = (after.z + before.z - 2 * z) / (dt * dt);
  const lateral = ax * cos(heading) - az * sin(heading);
  const turn = Math.tanh(lateral / 4.61);
  const soon = sample(0.54);
  const look = Math.tanh(5.41 * sin(atan2(soon.x - x, soon.z - z) - heading));
  return { x, z, heading, turn, look };
}

export function waveRun(w, sea, t, wave, side, lead, across = 0) {
  const age = (sea.cycle - wave) * w.period;
  const { start, duration, release } = timing(w);
  const { x, z, turn, look, heading } = carve(w, age, wave, side, across);
  const position = sea.world(x, z);
  const yaw = heading + atan2(sea.n.x, sea.n.z);
  const u = (age - start) / duration,
    end = age - release;
  const riding = smooth(0.64, 1.1, u) * (1 - smooth(-0.32, 0.11, end));
  const slip = -turn * (0.161 + 0.113 * w.steep) * riding;
  const orientation = sea.align(position, yaw, slip, -0.031, 0.012 + 0.013 * riding);
  const strokeTime = t + wave * 0.291;
  const stance = ride(strokeTime, turn, lead, w.steep, look);
  let motion;
  if (end > -0.58) {
    motion = exit(end, lead, wave % 2 === 0, stance);
  } else {
    // Accelerate the final pulls as the crest catches the tail. End with
    // one hand finishing a pull and the other recovering beside the ribs,
    // regardless of when the user selected this wave.
    const remaining = age - start;
    const beats =
      0.732 * remaining + 0.297 * Math.expm1(Math.min(remaining, 0) / 1.26) + 0.236 * Math.max(0, remaining);
    const stroke = paddle(beats, 1, (lead > 0 ? 0.805 : 0.305) + 0.014 * sin(wave * 2.35));
    const pose = takeOff(u, lead, stroke, stance);
    motion = { pose, board: v(), tilt: q(), paddling: u < 0.19 };
  }
  const height = mix(0.291, 0.706, smooth(0.42, 1.04, u));
  // Lift with the push-off, then follow the swimmer back down to the
  // surface. A wipeout leaves the rail earlier and has no upward push.
  const jump = wave % 2 !== 0;
  const lift = jump ? 0.187 * smooth(-0.23, 0.163, end) * (1 - smooth(0.25, 0.68, end)) : 0;
  const eye = position.clone().add(v(0, height + lift - 0.32 * smooth(jump ? 0.31 : 0.063, 0.69, end), 0));
  if (end > 0) {
    const drift = motion.pose.pos.clone().setY(0).applyQuaternion(orientation);
    eye.addScaledVector(drift, 0.55 * smooth(0, 0.71, end));
  }
  return {
    ...motion,
    position,
    orientation,
    eye,
    wet: 1,
    turn,
    spray: riding * (0.53 + 0.47 * Math.abs(turn)),
    x,
    z,
    heading,
  };
}
