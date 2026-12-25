import { clamp, mix, smooth, wrap } from '../../geo.js';
import { BODY, SIDES, foot, shoulderAt, handFrame, offset, point as v, rotation as q } from './rig.js';
import { paddle, palm, placeHands } from './water.js';

const { sin, cos, PI } = Math;
const TAU = 2 * PI;
const level = () => 0;
const straight = (x, z) => ({ x, z, yaw: 0 });

function plant(x, z, yaw, pitch, lift, floor) {
  const dx = 0.115 * sin(yaw),
    dz = 0.115 * cos(yaw);
  const slope = Math.atan((floor(x - dx, z - dz) - floor(x + dx, z + dz)) / 0.23);
  const bank = Math.atan((floor(x + dz, z - dx) - floor(x - dz, z + dx)) / 0.23);
  const leg = foot(x, floor(x, z) + lift, z, yaw, pitch);
  leg.frame = q(yaw, slope + pitch, bank);
  return leg;
}
export const STRIDE = 1.26;
export const PLANT = { forward: 0.268, width: 0.091, angle: 0.104 };

// Both feet use the same distance clock as the path. Through support the
// ankle moves backwards exactly as fast as the pelvis travels forwards.
// Progression during swing has zero velocity at both ends in world space.
export function walk(
  metres,
  t,
  { carry = 0, depth = 0, lower = 0, floor = level, step = STRIDE, at = straight } = {}
) {
  const phase = metres / step;
  const a = TAU * phase;
  const wade = smooth(0.03, 0.61, depth);
  const sway = 0.028 * sin(a - 0.04);
  const pos = v(
    sway + carry * 0.037 * lower,
    0.904 - 0.019 * cos(2 * a - 0.37) - 0.074 * wade - 0.089 * lower,
    0
  );
  pos.y -= 0.78 * clamp(0.652 - depth, 0, 0.325) * lower;
  const hips = q(-0.132 * cos(a), 0.065 + 0.091 * wade + 0.163 * lower, 0.043 * sin(a + 0.45));
  const chest = q(
    0.178 * cos(a) * (carry ? 0.49 : 1) + carry * 0.23 * lower,
    0.08 + 0.034 * sin(2 * a - 0.19) + 0.13 * wade + 0.35 * lower,
    -0.036 * carry - 0.051 * sin(a) - carry * 0.13 * lower
  );
  const head = q(
    0.086 * cos(a + 0.45) + 0.29 * sin(0.86 * t + 0.62),
    0.078 + 0.072 * sin(t * 0.71) + 0.31 * lower,
    0.027 * sin(a + 0.6)
  );
  const legs = [];
  for (const s of SIDES) {
    const u = wrap(phase + (s < 0 ? 0.5 : 0), 1);
    const swing = clamp((u - 0.585) / 0.415);
    const swingHeight = sin(PI * swing) ** 2;
    const advance = smooth(0.575, 0.995, u);
    const z = step * (PLANT.forward - u + advance);
    const x = s * (PLANT.width + 0.021 * swingHeight + 0.025 * wade);
    const lift = (0.056 + 0.21 * wade) * swingHeight;
    const toe = 0.592 * smooth(0.456, 0.625, u) * (1 - smooth(0.632, 0.84, u));
    const heel = 0.175 * (1 - smooth(0, 0.096, u) + smooth(0.866, 0.978, u));
    const ground = at(x, z);
    const leg = plant(ground.x, ground.z, ground.yaw + s * PLANT.angle, toe - heel, lift, floor);
    leg.pole = v(s * (0.154 + (s === carry ? 0.08 : 0.34) * wade), 0, 1);
    legs.push(leg);
    const hip = offset(v(), hips, s * BODY.pelvis, 0, 0);
    const dx = hip.x + pos.x - leg.ankle.x,
      dz = hip.z - leg.ankle.z;
    // Let the hips yield over the last two centimetres of knee extension.
    // This keeps a soft landing on a slope without sliding the heel.
    const limit = Math.sqrt(Math.max(0, (2 * BODY.segment - 0.001) ** 2 - dx * dx - dz * dz));
    const height = leg.ankle.y - hip.y + limit;
    const excess = Math.max(0, 0.021 - Math.abs(height - pos.y));
    pos.y = Math.min(pos.y, height) - (excess * excess) / (4 * 0.021);
  }

  const pose = { pos, hips, chest, head, legs, arms: [] };
  const arms = pose.arms;
  for (const s of SIDES) {
    const swing = -s * cos(a - 0.26);
    const shoulder = shoulderAt(pose, s);
    // Let the elbow open on the backswing. On sand the relaxed hand
    // barely clears the shorts. In the shallows it lifts for balance.
    const wrist = v(
      s * (0.242 + 0.078 * wade - 0.018 * swing) + sway,
      0,
      0.064 + (0.198 + 0.049 * wade) * swing
    );
    const reach = 0.568 - 0.021 * swing - 0.092 * wade;
    const dx = wrist.x - shoulder.x,
      dz = wrist.z - shoulder.z;
    wrist.y = shoulder.y - Math.sqrt(Math.max(0.054, reach * reach - dx * dx - dz * dz));
    arms.push({
      wrist,
      pole: v(s * 0.161, -0.067, -1),
      grip: 0.397 + 0.039 * sin(a + s) - 0.113 * wade,
      hand: handFrame(s, v(0.01 * s, -1, 0.26 * swing), v(-s, 0, -0.17)),
      amount: 0.64,
    });
  }
  if (!carry) return { pose };

  // Carry the board deck out, fingers curled below the bottom rail.
  // As it rolls onto the water the hand opens and slides across the deck.
  const slide = smooth(0, 0.84, lower);
  const board = v(
    carry * (mix(0.276 + 0.006 * sin(a), 0.547, lower) + 0.038 * sin(lower * PI)) + sway,
    mix(pos.y + 0.105, Math.max(0.495, depth + 0.026), lower),
    mix(0.029 + 0.017 * cos(a), 0.193, lower)
  );
  const tilt = q(
    0.021 * sin(a),
    (-0.057 + 0.029 * sin(2 * a + 0.17)) * (1 - lower),
    -carry * (1.309 - 0.015 * cos(a)) * (1 - lower)
  );
  const hand = arms[carry > 0 ? 0 : 1];
  hand.outward = 0.034 * (1 - slide);
  hand.wrist = offset(
    board,
    tilt,
    carry * mix(0.184, -0.159, slide),
    0.081 + 0.009 * sin(slide * PI) - 0.016 * slide,
    -0.016
  );
  hand.pole.set(carry, 0.012, -0.21 - 0.59 * slide);
  const palm = v(0, -1, 0);
  hand.hand = handFrame(carry, v(carry, -0.104, 0.03), palm)
    .slerp(handFrame(carry, v(-0.12 * carry, 0.062, 1), palm), slide)
    .premultiply(tilt);
  hand.amount = 1;
  hand.grip = mix(0.94, 0.069, smooth(0, 0.24, lower));
  return { pose, board, tilt };
}

// Dynamic shoulder circles, alternating thoracic rotations, then two side
// lunges. The soles stay on the sand, even when the actor changes direction.
export function warmUp(t, floor = level) {
  const k = wrap(t, 17.6);
  const circles = smooth(0, 0.45, k) * (1 - smooth(5.16, 5.94, k));
  const twist = smooth(5.41, 6.26, k) * (1 - smooth(10.3, 11.16, k));
  const angle = ((k - 0.1) * TAU) / 1.82;
  const swivel = twist * sin(((k - 6.02) * TAU) / 2.42);
  const lean = smooth(10.89, 11.66, k) * (1 - smooth(16.34, 17.5, k));
  const reach = sin(((k - 11.21) * TAU) / 5.74) * lean,
    load = Math.abs(reach);
  const hips = q(0.257 * swivel, 0.123 + 0.171 * load, -0.062 * reach);
  const chest = q(0.989 * swivel, 0.114 + 0.337 * load + 0.054 * sin(3 * angle) * circles, -0.146 * reach);
  const head = q(1.19 * swivel + 0.264 * reach, 0.061 + 0.173 * load, 0.046 * reach);
  const pos = v(
    0.223 * reach,
    0.869 - 0.179 * load - 0.026 * twist + 0.008 * sin(3 * angle) * circles,
    -0.042 - 0.084 * load
  );
  const legs = [],
    arms = [];
  for (const s of SIDES) {
    const x = 0.326 * s;
    legs.push({ ...plant(x, 0, 0.278 * s, 0, 0, floor), pole: v(s * 0.64, 0, 1) });
    const cycle = angle - 0.179 * s;
    const wrist = v(0.352 * s, 0.865, 0.154);
    wrist.lerp(
      v(s * (0.442 + 0.057 * sin(cycle)), 1.337 - 0.469 * cos(cycle), 0.057 + 0.424 * sin(cycle)),
      circles
    );
    wrist.lerp(offset(pos, chest, 0.569 * s, 0.412, 0.231), twist);
    wrist.lerp(v(pos.x + 0.117 * s, 1.203 - 0.169 * load, 0.391), lean);
    const pole = v(0.23 * s, 0, -1);
    pole.lerp(v(s * 0.62, -sin(cycle), -cos(cycle)), circles);
    pole.lerp(v(s * 0.3, -1, -0.47).applyQuaternion(chest), twist);
    pole.lerp(v(s * 0.985, -0.61, -0.25), lean);
    arms.push({ wrist, pole, grip: 0.166 + 0.52 * lean });
  }
  return { pos, hips, chest, head, legs, arms };
}

function shift(pose, d) {
  pose.pos.add(d);
  for (const arm of pose.arms) arm.wrist.add(d);
  for (const leg of pose.legs) leg.ankle.add(d);
  return pose;
}

// From a waist-deep wade to the first paddle. Both hands take the
// weight, then the feet push off the sand. The pelvis moves across the
// rail only after the trailing knee has risen above it.
export function mount(start, side, u, t) {
  const turn = smooth(0, 0.258, u),
    lift = smooth(0.203, 0.443, u);
  const dive = smooth(0.293, 0.615, u),
    slide = smooth(0.475, 0.798, u);
  const settle = smooth(0.62, 0.819, u);
  const board = start.board.clone();
  board.x *= 1 - slide;
  board.z *= 1 - smooth(0.438, 0.794, u);
  const tilt = start.tilt.clone().slerp(q(), turn);
  const ready = shift(paddle(t), board);
  const launch = start.pose,
    pose = { arms: [], legs: [] };
  const hips = v(side * 0.043, board.y - 0.117, -0.016);
  hips.lerp(v(side * 0.083, board.y + 0.263, -0.104), lift);
  hips.y += 0.036 * sin(PI * dive);
  pose.pos = launch.pos.clone().lerp(hips, turn).lerp(ready.pos, settle);
  pose.hips = launch.hips
    .clone()
    .slerp(q(0.31 * side, 0.49, -0.13 * side), turn)
    .slerp(q(0.07 * side, 1.51, -0.14 * side), dive)
    .slerp(ready.hips, settle);
  pose.chest = launch.chest
    .clone()
    .slerp(q(0.815 * side, 0.887, -0.115 * side), turn)
    .slerp(q(0.72 * side, 1.423, -0.114 * side), dive)
    .slerp(ready.chest, slide);
  pose.head = launch.head
    .clone()
    .slerp(q(side * 0.736, 0.758), turn)
    .slerp(ready.head, slide);
  for (let i = 0; i < 2; ++i) {
    const s = SIDES[i],
      near = s === side;
    const hand = palm(s, near ? 0.121 + 0.052 * slide : 0.173);
    hand.wrist.add(board);
    const reach = near ? smooth(0.038, 0.383, u) : turn;
    const a = launch.arms[i];
    hand.wrist.lerp(a.wrist, 1 - reach);
    hand.wrist.y += (near ? 0.012 : 0.045) * sin(PI * reach);
    hand.pole.lerp(a.pole, 1 - reach);
    if (!near) {
      // Bring the free hand forward around the rib cage.
      hand.wrist.z += 0.347 * sin(PI * reach);
      hand.wrist.x += s * 0.128 * sin(PI * reach);
      hand.pole.x += s * 0.88 * sin(PI * reach);
      hand.pole.y -= 0.53 * sin(PI * reach);
    }
    hand.hand.slerp(a.hand, 1 - reach);
    hand.amount = mix(a.amount, 1, reach);
    hand.grip = mix(a.grip, 0.015, reach);
    pose.arms.push(hand);

    const kick = smooth(near ? 0.198 : 0.258, near ? 0.569 : 0.652, u);
    const push = smooth(near ? 0.147 : 0.184, near ? 0.385 : 0.436, u);
    const theta = 1.503 * kick;
    const hip = offset(pose.pos, pose.hips, BODY.pelvis * s, 0, 0);
    const link = (a, x) => v(x, -cos(a), -sin(a)).setLength(BODY.segment);
    const trailing = hip
      .add(link(theta, -side * 0.22 * sin(PI * kick)))
      .add(link(theta + 0.363, -side * 0.116 * sin(PI * kick) - s * 0.073));
    const leg = launch.legs[i],
      out = ready.legs[i];
    pose.legs.push({
      ankle: leg.ankle.clone().lerp(trailing, push).lerp(out.ankle, settle),
      pole: leg.pole
        .clone()
        .lerp(v(s * 0.105, -sin(theta), cos(theta)), push)
        .lerp(out.pole, settle),
      frame: leg.frame
        .clone()
        .slerp(q(-0.125 * s, 0.874 + theta), push)
        .slerp(out.frame, settle),
      toe: leg.toe * (1 - push),
    });
  }
  pose.arms = placeHands(ready, pose, 1 - smooth(0.784, 1, u), board.y);
  return { board, tilt, pose };
}
