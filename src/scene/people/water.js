import { clamp, mix, smooth, wrap } from '../../geo.js';
import {
  BODY,
  SIDES,
  foot,
  shoulderAt,
  headAt,
  handFrame,
  interpolate,
  offset,
  point as v,
  rotation as q,
} from './rig.js';

export const DECK = 0.036;
const TAU = Math.PI * 2;
const { sin, cos, PI } = Math;
const neutral = () => ({ legs: [], arms: [] });

// Catmull-Rom interpolation through the catch, underwater pull, exit at
// the hip, elbow-led recovery and relaxed entry. One lap per arm, not per stroke.
const stroke = [
  [0.26, 0.043, 0.84],
  [0.287, -0.105, 0.774],
  [0.316, -0.236, 0.544],
  [0.336, -0.253, 0.267],
  [0.339, -0.133, 0.003],
  [0.342, 0.005, -0.144],
  [0.417, 0.132, -0.048],
  [0.574, 0.21, 0.174],
  [0.57, 0.218, 0.464],
  [0.417, 0.161, 0.715],
];
function track(u) {
  const pos = u * stroke.length,
    k = Math.floor(pos),
    f = pos - k;
  const [a, b, c, d] = [-1, 0, 1, 2].map(j => stroke[wrap(k + j, stroke.length)]);
  return v(
    ...b.map(
      (b, i) =>
        b +
        f *
          0.5 *
          (c[i] - a[i] + f * (2 * a[i] - 5 * b + 4 * c[i] - d[i] + f * (3 * (b - c[i]) + d[i] - a[i])))
    )
  );
}

function prone(t, phase, effort = 1) {
  const pose = neutral();
  const roll = effort * 0.105 * sin(phase + 0.8);
  const nod = 0.018 * sin(phase * 2);
  pose.pos = v(0.008 * sin(phase), 0.191 + nod * 0.22, -0.16);
  pose.hips = q(0, 1.564, -0.43 * roll);
  pose.chest = q(roll * 0.45, 1.369 + nod, roll);
  pose.head = q(0.118 * sin(t * 0.97), 0.408 + 0.04 * sin(t * 2.35) + nod, roll * 0.25);
  for (const s of SIDES) {
    // Slight knee flexion and small alternating kicks, with the feet together.
    const lift = 0.5 + 0.5 * s * sin(phase * 2 + 0.36);
    const hip = offset(pose.pos, pose.hips, BODY.pelvis * s, 0, 0);
    const knee = v(0.094 * s, 0.162 + 0.003 * lift);
    const ankle = v(s * (0.055 + 0.013 * cos(phase)), 0.209 + 0.092 * lift);
    for (const [a, b] of [
      [hip, knee],
      [knee, ankle],
    ]) {
      b.z = a.z - Math.sqrt(BODY.segment ** 2 - (a.x - b.x) ** 2 - (a.y - b.y) ** 2);
    }
    pose.legs.push({
      ankle,
      knee,
      support: 0.103,
      frame: q(-s * 0.105, 2.63 - 0.23 * lift, s * 0.095),
      pole: v(0.072 * s, -1, 0.14),
      toe: 0,
    });
  }
  return pose;
}

export function paddle(t, cadence = 0.74, phase = 0, effort = 1) {
  const u = t * cadence + phase;
  const pose = prone(t, u * TAU, effort);
  for (const s of SIDES) {
    const k = wrap(u + (s < 0 ? 0.5 : 0), 1);
    const wrist = track(k);
    wrist.x *= s;
    const recovery = smooth(0.37, 0.56, k) * (1 - smooth(0.79, 0.99, k));
    const catchWater = smooth(0, 0.13, k) * (1 - smooth(0.33, 0.54, k));
    // The hand turns into a vertical blade under the shoulder. It clears
    // the water with the little finger first before reaching forward again.
    const hand = handFrame(
      s,
      v(0.15 * s, -0.38 - 0.64 * catchWater, 1 - 0.97 * catchWater),
      v(-0.17 * s - 0.67 * s * recovery, -1 + 0.85 * catchWater, -0.88 * catchWater)
    );
    pose.arms.push({
      wrist,
      pole: v(s * (0.78 + 0.24 * recovery), 0.48 + 0.72 * recovery, -0.7 + 0.41 * recovery),
      hand,
      amount: 1 - 0.67 * recovery,
      grip: 0.055 + 0.19 * recovery,
    });
  }
  return pose;
}

export function seated(t, seed = 0) {
  const pose = neutral();
  const sway = 0.055 * sin(t * 0.9 + seed);
  pose.pos = v(0, 0.156, -0.145);
  pose.hips = q(0, 0.13, sway);
  pose.chest = q(0.115 * sin(0.47 * t + seed), 0.19 + 0.025 * cos(t * 1.6), -0.43 * sway);
  pose.head = q(0.81 * sin(0.45 * t + seed) + 0.26 * sin(t * 0.24), 0.04 + 0.12 * cos(t * 0.62), -0.06);
  for (const s of SIDES) {
    const kick = sin(1.43 * t + seed + s * 1.5);
    const hip = offset(pose.pos, pose.hips, BODY.pelvis * s, 0, 0);
    const pole = v(0.31 * s, -0.044 + 0.015 * kick, 0.304);
    const knee = hip.clone().add(pole.clone().setLength(BODY.segment));
    const ankle = v(0.369 * s, -0.361, 0.02 + 0.167 * kick);
    ankle.sub(knee).setLength(BODY.segment).add(knee);
    pose.legs.push({
      ankle,
      knee,
      frame: q(0.18 * s, 0.93 + 0.13 * kick, -0.16 * s),
      pole,
      toe: 0,
    });
    pose.arms.push({
      wrist: v(0.208 * s, 0.073, 0.203 + 0.021 * s * sin(t * 0.62)),
      pole: v(0.51 * s, 0.075, -1),
      hand: handFrame(s, v(s * 0.87, -0.245, 0.67), v(-s * 0.5, -1, 0)),
      grip: 0.32,
    });
  }
  return pose;
}

// Turn astride the board. First plant the hands, then sweep the thighs
// around the rails and let the shins drop into the water. A straight
// interpolation between the ankles would take both knees through the deck.
export function sitUp(t, u) {
  const prone = paddle(t);
  if (u <= 0) return prone;
  const waiting = seated(t);
  if (u >= 1) return waiting;
  const swing = smooth(0.088, 1, u);
  const pose = interpolate(prone, waiting, swing);
  pose.pos.y += 0.066 * sin(PI * swing);
  const brace = smooth(0, 0.29, u);
  const plant = { ...waiting, arms: SIDES.map(s => palm(s)) };
  const support = interpolate(plant, waiting, smooth(0.57, 0.98, u));
  pose.arms = placeHands(prone, support, brace);
  if (swing === 0) return pose;
  for (let i = 0; i < 2; ++i) {
    const s = SIDES[i],
      leg = pose.legs[i];
    const hip = p => offset(p.pos, p.hips, BODY.pelvis * s, 0, 0);
    const a = prone.legs[i],
      b = waiting.legs[i];
    const start = a.knee.clone().sub(hip(prone)),
      end = b.knee.clone().sub(hip(waiting));
    const angle = mix(Math.atan2(s * start.x, -start.z), Math.atan2(s * end.x, -end.z), swing);
    const height = mix(start.y, end.y, swing) + 0.047 * sin(PI * swing);
    const span = Math.sqrt(BODY.segment ** 2 - height ** 2);
    leg.pole = v(s * span * sin(angle), height, -span * cos(angle));
    const knee = hip(pose).add(leg.pole);
    const shin = a.ankle
      .clone()
      .sub(a.knee)
      .lerp(b.ankle.clone().sub(b.knee), smooth(0.19, 1, swing));
    shin.x += s * 0.047 * sin(PI * swing);
    leg.ankle = knee.add(shin.setLength(BODY.segment));
    const axis = leg.ankle.clone().sub(hip(pose)).normalize();
    leg.pole.addScaledVector(axis, -axis.dot(leg.pole)).normalize();
    leg.pole.lerp(a.pole, 1 - smooth(0.09, 0.27, u));
  }
  return pose;
}

function stance(s, lead) {
  const front = s === lead;
  return {
    ...foot(
      lead * (front ? 0.022 : 0.046),
      DECK + (front ? 0.001 : 0.011),
      front ? 0.224 : -0.468,
      -lead * (front ? 0.975 : 1.55)
    ),
    pole: v(-lead * (front ? 0.58 : 0.93), 0.04, front ? 0.97 : 0.41),
  };
}

// A rail change starts in the gaze and leading shoulder, propagates
// through the hips, then unloads the board. Regular and goofy mirror the feet.
export function ride(t, turn, lead, power = 0.55, look = turn) {
  const pose = neutral();
  const cycle = 0.5 + 0.5 * sin(t * 2.89 + 0.5 * lead);
  const compression = clamp(
    0.115 + 0.355 * cycle + 0.367 * Math.abs(turn) + 0.19 * power + 0.097 * Math.abs(look)
  );
  const reachTurn = mix(turn, look, 0.62);
  pose.pos = v(
    lead * (0.051 + 0.068 * compression) + turn * 0.063,
    0.82 - 0.202 * compression,
    -0.127 + 0.058 * sin(t * 2.16) + 0.025 * lead * look
  );
  pose.hips = q(-lead * 1.174 + 0.142 * turn, 0.11 + 0.25 * compression, 0.03 * sin(t * 1.47) - 0.046 * turn);
  pose.chest = q(
    -lead * (0.81 + 0.14 * sin(t * 1.83)) + 0.317 * reachTurn,
    0.23 + 0.35 * compression - 0.09 * lead * turn,
    -0.18 * turn + 0.086 * lead
  );
  pose.head = q(
    0.503 * look - 0.075 * lead + 0.087 * sin(t * 2.74 + 0.8),
    0.055 + 0.135 * compression,
    0.081 * turn
  );
  for (const s of SIDES) {
    const front = s === lead;
    pose.legs.push(stance(s, lead));
    const high = turn * lead * (front ? 0.124 : -0.155);
    const reach = sin(t * 2.26 + (front ? 1.5 : 0));
    const direction = v(
      lead * (front ? -0.46 - 0.17 * reach : -0.104 + 0.23 * reach) + 0.219 * reachTurn,
      (front ? -0.103 : -0.183) + high - 0.117 * compression + 0.113 * reach,
      (front ? 0.433 : -0.524) + 0.092 * reach
    );
    const wrist = shoulderAt(pose, s).add(direction.setLength(0.474 + 0.049 * reach));
    pose.arms.push({
      wrist,
      pole: v(lead * 0.62, -1, front ? -0.23 : 0.14),
      pronation: 0.94 + 0.161 * reach,
      grip: 0.223 + 0.062 * reach,
    });
  }
  return pose;
}

export function palm(s, z = 0.173) {
  return {
    wrist: v(0.16 * s, DECK + 0.026, z),
    pole: v(s * 0.48, 0.29, -1),
    hand: handFrame(s, v(0.08 * s, -0.042, 1), v(0, -1, 0)),
    grip: 0.015,
  };
}

// Clear the rail before planting a palm. The small arc is higher for
// the pulling hand than for the hand already recovering above the water.
export function placeHands(start, finish, progress, level = 0) {
  if (progress <= 0) return start.arms;
  if (progress >= 1) return finish.arms;
  const arms = interpolate(start, finish, progress).arms;
  const arc = sin(PI * progress);
  for (let i = 0; i < 2; ++i) {
    const wrist = arms[i].wrist;
    const height = start.arms[i].wrist.y - level;
    wrist.y += clamp(0.095 - 0.87 * height, 0, 0.283) * arc;
    wrist.x += SIDES[i] * (0.098 + 0.065 * smooth(0.0, 0.21, -height)) * arc;
  }
  return arms;
}

// About one second from the last pull to riding. Weight stays on the palms
// while the pelvis rises and the forward knee passes between the arms.
export function takeOff(u, lead, start, finish) {
  if (u <= -0.072) return start;
  if (u >= 1) return finish;
  const pose = neutral();
  const press = smooth(0.16, 0.455, u);
  const tuck = smooth(0.36, 0.645, u);
  const pivot = smooth(0.37, 0.765, u);
  const release = smooth(0.56, 0.86, u);
  const open = smooth(0.6, 1, u);
  pose.pos = v(
    lead * (0.018 * tuck + 0.052 * pivot),
    0.202 + 0.111 * press + 0.257 * tuck,
    -0.162 - 0.041 * press + 0.163 * tuck - 0.065 * open
  );
  pose.hips = q(-lead * 0.993 * pivot, 1.56 - 0.285 * press - 0.865 * pivot, 0.055 * lead * tuck);
  pose.chest = q(-lead * 0.68 * pivot, 1.4 - 0.375 * press + 0.752 * tuck - 1.067 * open, 0.038 * lead);
  pose.head = q(-lead * 0.104 * pivot, 0.446 - 0.202 * press + 0.25 * tuck - 0.32 * open, -0.064 * lead);
  const low = smooth(0.76, 1, u);
  pose.pos.lerp(finish.pos, low);
  pose.hips.slerp(finish.hips, low);
  pose.chest.slerp(finish.chest, low);
  pose.head.slerp(finish.head, low);
  for (let i = 0; i < 2; ++i) {
    const s = SIDES[i],
      front = s === lead;
    const planted = finish.legs[i],
      a = start.legs[i];
    const drive = front ? smooth(0.39, 0.739, u) : smooth(0.31, 0.59, u);
    const raised = sin(Math.PI * drive);
    const ankle = a.ankle.clone().lerp(planted.ankle, drive);
    ankle.y += raised * (front ? 0.205 : 0.126);
    ankle.x += raised * s * (front ? 0.151 : 0.064);
    const frame = a.frame.clone().slerp(planted.frame, drive);
    const pole = a.pole.clone().lerp(planted.pole, drive);
    pole.z += 0.41 * raised;
    pose.legs.push({ ankle, frame, pole, toe: 0, support: 0.103 });
    const grip = palm(s);
    // Finish the push before peeling the fingers off the deck.
    grip.wrist.y += release * 0.105 + 0.102 * sin(PI * release);
    pose.arms.push(grip);
  }
  const arms = interpolate(pose, finish, release);
  for (let i = 0; i < 2; ++i) {
    const s = SIDES[i],
      arm = arms.arms[i];
    // Rise with the shoulder, carrying the hands outside the advancing
    // knee. A straight line to the final pose would cross the shoulder.
    arm.wrist.addScaledVector(shoulderAt(pose, s).sub(shoulderAt(finish, s)), release);
    arm.wrist.x += s * 0.129 * sin(PI * release);
    if (s !== lead) {
      arm.pole.x += s * 0.94 * sin(PI * release);
      arm.pole.z += 0.44 * sin(PI * release);
    }
    arm.wrist.z += (s === lead ? 0.181 : -0.117) * sin(PI * release);
    arm.amount = 1 - smooth(0.591, 0.722, u);
  }
  pose.arms = arms.arms;
  const land = smooth(-0.072, 0.224, u);
  const loaded = interpolate(start, pose, land);
  loaded.arms = placeHands(start, pose, land);
  for (const leg of loaded.legs) leg.support = 0.103;
  return loaded;
}

// All times in seconds relative to the instant the last foot loses contact.
// The deck and the pelvis have independent transforms from that instant.
// The falling surfer tucks and protects the head. The deliberate exit
// straightens a loaded back leg, then draws up both knees clear of the rail.
export function exit(t, lead, fall, base) {
  const sign = fall ? -lead : lead;
  const load = smooth(-0.58, -0.245, t);
  const push = smooth(-0.264, 0.018, t);
  const fly = smooth(-0.018, 0.425, t);
  const contact = fall ? 0.29 : 0.505;
  const impact = fall ? 0.405 : 0.64;
  const swim = smooth(impact + 0.026, impact + 0.7, t);
  const sink = smooth(impact - 0.12, impact + 0.37, t);
  const air = Math.max(0, t);
  const pose = neutral();
  const spread = 1 - smooth(0.08, impact + 0.18, t);
  pose.pos = v(
    sign * (0.094 * load + 0.102 * push),
    fall ? 0.661 - 0.08 * load : 0.642 - 0.124 * load + 0.291 * push,
    -0.138
  );
  pose.hips = q(-lead * (1.22 - 0.68 * fly), 0.32 - 0.18 * fly, -sign * 0.151 * load);
  pose.chest = q(-lead * (0.74 - 0.38 * fly), 0.546 - 0.45 * push, -sign * (fall ? 0.33 : 0.12));
  pose.head = q(sign * (0.32 + 0.25 * fly), 0.113 + (fall ? 0.346 : 0.111) * fly, -0.1 * sign);
  const drift = (fall ? 1.59 : 1.94) * Math.min(air, impact) + 0.19 * sink;
  const rise = (fall ? 0.18 : 1.86) * air - 4.905 * air * air;
  const lean = -sign * ((fall ? 1.52 : 0.21) * fly - (fall ? 0.97 : 0.19) * swim);
  const rotation = q(0.3 * air * sign, fall ? -0.28 * fly : 0.035 * fly, lean);
  const center = pose.pos.clone();
  const head = headAt(pose);
  const setRail = q(0, 0, sign * 0.199 * load * (1 - fly));
  for (const s of SIDES) {
    const leg = stance(s, lead);
    const float = smooth(s === lead ? -0.097 : 0, 0.302, t);
    leg.ankle.lerp(
      v(s * 0.166, (fall ? 0.155 : 0.243) + (s === lead ? 0.105 : 0), s * lead * 0.147 - 0.14),
      float
    );
    leg.pole.lerp(v(-lead * 0.47, 0, 1), float);
    leg.frame.slerp(q(-lead * 0.55, 0.81, -s * 0.12), float);
    // Bank both soles with the rail until the last toes push clear.
    leg.ankle.applyQuaternion(setRail);
    leg.frame.premultiply(setRail);
    pose.legs.push(leg);
    const guard = smooth(fall ? 0.036 : 0.3, fall ? 0.31 : 0.567, t);
    const shoulder = shoulderAt(pose, s);
    const at = v(
      s * (0.29 + 0.14 * spread),
      -0.256 + 0.42 * push + 0.19 * s * sign,
      s * 0.32 * lead
    ).setLength(0.5);
    const guardPoint = fall
      ? offset(head, pose.head, s * 0.123, 0.014, 0.049)
      : shoulder.clone().add(v(s * 0.071, -0.18, 0.367));
    const wrist = shoulder.add(at).lerp(guardPoint, guard);
    wrist.x += s * 0.148 * smooth(0.37, 0.73, t);
    if (fall) wrist.z += 0.121 * sin(PI * guard);
    const pole = v(s * 0.84, -0.47 + guard * 0.34, s === lead ? -0.46 : 0.34 - 0.7 * guard);
    if (fall && s === lead) pole.z += 0.51 * smooth(0.104, 0.322, t);
    if (!fall) pole.lerp(v(s * 0.46, -1, -0.38), smooth(-0.06, 0.25, t));
    const arm = { wrist, pole, grip: 0.2 + (fall ? 0.033 : 0.15) * guard };
    if (fall) {
      arm.hand = handFrame(s, v(-s * 0.15, 1, -0.28), v(-s, 0, 0)).premultiply(pose.head);
      arm.amount = smooth(0.126, 0.313, t);
    }
    pose.arms.push(arm);
  }
  const displacement = v(sign * drift, mix(rise, -1.087, sink), -0.49 * Math.min(air, 0.73));
  const transform = p => p.sub(center).applyQuaternion(rotation).add(center).add(displacement);
  for (const arm of pose.arms) {
    transform(arm.wrist);
    arm.pole.applyQuaternion(rotation);
    if (arm.hand) arm.hand.premultiply(rotation);
  }
  for (const leg of pose.legs) {
    transform(leg.ankle);
    leg.pole.applyQuaternion(rotation);
    leg.frame.premultiply(rotation);
  }
  for (const key of ['hips', 'chest', 'head']) pose[key].premultiply(rotation);
  pose.pos.add(displacement);
  const bob = 0.044 * sin(t * 4.2);
  const afloat = {
    pos: v(sign * (fall ? 1.27 : 1.58), -0.49 + bob, -0.57),
    hips: q(),
    chest: q(-sign * 0.61, 0.095),
    head: q(-sign * 1.013, 0.018),
  };
  afloat.arms = SIDES.map(s => ({
    wrist: offsetArm(afloat.pos, s, t),
    pole: v(0.6 * s, -0.86, -0.4),
    grip: 0.11,
  }));
  afloat.legs = SIDES.map(s => ({
    ankle: afloat.pos.clone().add(v(0.17 * s, -0.69, -0.13 + 0.148 * s * sin(3.47 * t))),
    frame: q(0, 0.74),
    pole: v(0.35 * s, -0.22, 0.95),
    toe: 0,
  }));
  const transition = interpolate(base, pose, load);
  if (load > 0 && load < 1) transition.legs = pose.legs;
  const swimmer = interpolate(transition, afloat, swim);
  if (fall && swim > 0 && swim < 1) {
    // Reach forward from the head guard before sculling out to both
    // sides. The wrist should clear the shoulder as the body rolls up.
    for (const arm of swimmer.arms) arm.wrist.z += 0.249 * sin(PI * swim);
  }
  return {
    pose: swimmer,
    board: v(-sign * (0.41 * fly + 0.215 * sink), (fall ? 0.134 : 0.058) * sin(fly * Math.PI), 0.284 * fly),
    tilt: q(
      sign * 0.26 * fly,
      -(fall ? 0.32 : 0.12) * sin(fly * Math.PI),
      sign * (0.199 * load - (fall ? 1.04 : 0.46) * sin(0.98 * Math.PI * fly)) * (1 - swim)
    ),
    splash: t - contact,
    tumble: fall,
    hit: v(sign * (fall ? 1.035 : 1.321), 0, -0.389),
  };
}

function offsetArm(pos, s, t) {
  return pos
    .clone()
    .add(v(s * (0.4 + 0.119 * sin(t * 3.48)), 0.527 + 0.066 * sin(t * 3.81), 0.31 + 0.08 * cos(t * 4.15)));
}
