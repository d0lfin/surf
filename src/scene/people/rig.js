import * as T from '../../../vendor/three/three.module.min.js';
import { RIDER_HEIGHT } from '../../break.js';
import { clamp, mix } from '../../geo.js';

// Actor space is in metres: +Z towards the nose, +X the actor's left in
// neutral stance. The two bind poses share joint lengths and conventions.
const ankle = 0.072,
  segment = 0.43;
export const BODY = Object.freeze({
  ankle,
  segment,
  hip: 0,
  headTop: RIDER_HEIGHT - (ankle + 2 * segment),
  shoulder: 0.182,
  pelvis: 0.107,
  upper: 0.275,
  lower: 0.265,
});
export const SIDES = [1, -1];
export const BASE = [5, 16]; // paired bones, in the order written by scripts/people/build.py
const LIMBS = 27,
  PHALANGES = 12;
export const BONE_COUNT = LIMBS + 2 * PHALANGES;
export const point = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
export const rotation = (yaw = 0, pitch = 0, roll = 0) =>
  new T.Quaternion().setFromEuler(new T.Euler(pitch, yaw, roll, 'YXZ'));
export const offset = (p, q, x, y, z) => point(x, y, z).applyQuaternion(q).add(p);
const mat = new T.Matrix4();
const axis = point(),
  bend = point(),
  x = point(),
  y = point(),
  z = point();
const twist = new T.Quaternion();
const down = point(0, -1);
const up = point(0, 1);
const unit = point(1, 1, 1);

export function foot(x, floor, z, yaw = 0, pitch = 0, bank = 0) {
  // Roll around the heel at initial contact and the metatarsals at push-off.
  const lever = pitch > 0 ? 0.148 : -0.052;
  const frame = rotation(yaw, pitch, bank);
  const contact = point(0, 0, lever).applyQuaternion(rotation(yaw));
  const ankle = offset(point(x, floor, z).add(contact), frame, 0, BODY.ankle, -lever);
  return { ankle, frame, toe: -Math.max(0, pitch) };
}

export function handFrame(side, fingers, palm) {
  y.copy(fingers).normalize().negate();
  x.copy(palm).multiplyScalar(-side);
  z.crossVectors(x, y).normalize();
  x.crossVectors(y, z);
  return new T.Quaternion().setFromRotationMatrix(mat.makeBasis(x, y, z)).normalize();
}

export function neutral() {
  const pos = point(0, ankle + 2 * segment);
  return {
    pos,
    hips: rotation(),
    chest: rotation(),
    head: rotation(),
    arms: SIDES.map(s => ({
      wrist: point(s * 0.32, 0.907, 0.12),
      pole: point(0.18 * s, -0.08, -1),
      grip: 0.2,
    })),
    legs: SIDES.map(s => ({ ...foot(s * 0.107, 0, 0), pole: point(0, 0, 1) })),
  };
}

// Blend targets, then solve. Interpolating skin matrices directly shortens
// the limbs and makes the standing foot drift during transfers of weight.
export function interpolate(a, b, t) {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const lerp = (a, b) => a.clone().lerp(b, t);
  const turn = (a, b) => a.clone().slerp(b, t);
  const result = {
    pos: lerp(a.pos, b.pos),
    hips: turn(a.hips, b.hips),
    chest: turn(a.chest, b.chest),
    head: turn(a.head, b.head),
    legs: [],
    arms: [],
  };
  for (let i = 0; i < 2; i++) {
    const l = a.legs[i],
      k = b.legs[i],
      arm = a.arms[i],
      other = b.arms[i];
    result.legs.push({
      ankle: lerp(l.ankle, k.ankle),
      frame: turn(l.frame, k.frame),
      pole: lerp(l.pole, k.pole),
      toe: mix(l.toe, k.toe, t),
    });
    result.arms.push({
      wrist: lerp(arm.wrist, other.wrist),
      pole: lerp(arm.pole, other.pole),
      grip: mix(arm.grip, other.grip, t),
      hand: arm.hand || other.hand,
      outward: mix(arm.outward || 0, other.outward || 0, t),
      pronation: mix(arm.pronation || 0, other.pronation || 0, t),
      amount: mix(arm.amount ?? Number(!!arm.hand), other.amount ?? Number(!!other.hand), t),
    });
    if (arm.hand && other.hand) result.arms[i].hand = turn(arm.hand, other.hand);
  }
  return result;
}

function aim(joint, end) {
  y.subVectors(joint.at, end).normalize();
  z.crossVectors(x, y);
  joint.q.setFromRotationMatrix(mat.makeBasis(x, y, z)).normalize();
}

function limb(root, hinge, end, target, pole, a, b, leg, support) {
  axis.subVectors(target, root.at);
  const len = clamp(axis.length(), Math.abs(a - b) + 0.0005, a + b - 1e-6);
  if (axis.lengthSq() < 1e-12) axis.copy(down);
  axis.normalize();
  bend.copy(pole).addScaledVector(axis, -axis.dot(pole));
  if (bend.lengthSq() < 1e-10) {
    bend.set(0, 0, 1);
    if (Math.abs(axis.z) > 0.95) bend.copy(up);
    bend.addScaledVector(axis, -axis.dot(bend));
  }
  bend.normalize();
  const along = (len * len + a * a - b * b) / (2 * len);
  hinge.at
    .copy(root.at)
    .addScaledVector(axis, along)
    .addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along)));
  end.at.copy(root.at).addScaledVector(axis, len);
  x.crossVectors(axis, bend).multiplyScalar(leg ? -1 : 1);
  // While prone the kneecap can rest on the deck. The free ankle
  // follows the change of knee height without altering either link.
  if (leg && hinge.at.y < support) {
    const dy = support - root.at.y;
    axis
      .subVectors(hinge.at, root.at)
      .setY(0)
      .setLength(Math.sqrt(Math.max(0, a * a - dy * dy)));
    hinge.at.copy(root.at).add(axis.setY(dy));
    axis.subVectors(target, hinge.at).setLength(b);
    end.at.copy(hinge.at).add(axis);
    x.crossVectors(bend.subVectors(hinge.at, root.at), axis).normalize();
  }
  aim(root, hinge.at);
  aim(hinge, end.at);
}

function child(bone, parent, frame, a, b, c) {
  bone.at.set(a, b, c).applyQuaternion(frame).add(parent.at);
}

// Absolute bone frames avoid error accumulation. The skeleton is detached
// from the world transform so the same motion can play on any rolling deck.
export function skeleton(bind) {
  const joints = Array.from({ length: bind ? BONE_COUNT : LIMBS }, () => ({ at: point(), q: rotation() }));
  if (!bind) return joints;
  for (const [i, b] of BASE.entries()) {
    const r = LIMBS + i * PHALANGES;
    const ids = [
      [r, r + 1, r + 2],
      [b + 5, r + 3, r + 4],
      [r + 5, r + 6, r + 7],
      [r + 8, r + 9, r + 10],
      [b + 6, r + 11],
    ];
    // Measure each finger in its own hand's bind frame once. Knuckle
    // spacing and phalanx lengths differ between the two meshes.
    joints[b + 4].digits = ids.map(chain =>
      chain.map((id, k) => {
        const parent = k ? chain[k - 1] : b + 4;
        const rest = point().setFromMatrixPosition(mat.copy(bind[id]).invert()).applyMatrix4(bind[parent]);
        return { child: joints[id], parent: joints[parent], rest };
      })
    );
  }
  return joints;
}

const spread = [0.191, -0.039, -0.214, -0.271];
const curl = [0.92, 1.08, 0.54];
function flexHand(wrist, s, g) {
  const close = clamp(0.24 + 2.55 * g);
  for (let d = 0; d < 5; ++d) {
    const chain = wrist.digits[d];
    for (let k = 0; k < chain.length; ++k) {
      const { child, parent, rest } = chain[k];
      child.at.copy(rest);
      if (!k && d < 4) {
        child.at.x *= 0.35;
        child.at.y *= 0.924;
        child.at.z *= 1 - 0.164 * close;
      }
      if (!k && d === 4) child.at.x += s * (0.014 * (1 - close) - 0.013 * g);
      child.at.applyQuaternion(parent.q).add(parent.at);
      child.q.copy(parent.q);
      if (d === 4) {
        // Opposition at the thumb base and flexion at its last joint.
        if (!k) child.q.multiply(twist.setFromAxisAngle(up, -s * 0.64 * g));
        child.q.multiply(twist.setFromAxisAngle(z.set(0, 0, 1), k ? -s * 0.38 * g : s * 0.34 * (1 - g)));
      } else {
        if (!k) child.q.multiply(twist.setFromAxisAngle(x.set(1, 0, 0), spread[d] * close));
        child.q.multiply(twist.setFromAxisAngle(z.set(0, 0, 1), -s * curl[k] * g * (0.895 + 0.063 * d)));
      }
    }
  }
}

function torso(joints, pose) {
  const [hip, waist, chest, neck, head] = joints;
  hip.at.copy(pose.pos);
  hip.q.copy(pose.hips);
  waist.q.copy(pose.hips).slerp(pose.chest, 0.54);
  chest.q.copy(pose.chest);
  neck.q.copy(pose.chest).slerp(pose.head, 0.56);
  head.q.copy(pose.head);
  child(waist, hip, twist.copy(hip.q).slerp(waist.q, 0.55), 0, 0.14, 0);
  child(chest, waist, waist.q, 0, 0.15, 0);
  child(neck, chest, chest.q, 0, 0.258, 0.018);
  child(head, neck, neck.q, 0, BODY.headTop - 0.548 - 0.155, 0.033);
}

const guide = skeleton();
export function shoulderAt(pose, side) {
  torso(guide, pose);
  return offset(guide[2].at, pose.chest, side * BODY.shoulder, 0.173, 0.022);
}

export function headAt(pose) {
  torso(guide, pose);
  return guide[4].at.clone();
}

export function solve(joints, pose, bones) {
  torso(joints, pose);
  const hip = joints[0],
    chest = joints[2];
  for (let i = 0; i < 2; ++i) {
    const s = SIDES[i],
      b = BASE[i],
      arm = pose.arms[i],
      leg = pose.legs[i];
    const collar = joints[b],
      shoulder = joints[b + 1],
      elbow = joints[b + 2],
      forearm = joints[b + 3];
    const wrist = joints[b + 4],
      fingers = joints[b + 5],
      thumb = joints[b + 6];
    const thigh = joints[b + 7],
      knee = joints[b + 8],
      foot = joints[b + 9],
      toe = joints[b + 10];
    child(thigh, hip, hip.q, s * BODY.pelvis, 0, 0);
    limb(thigh, knee, foot, leg.ankle, leg.pole, segment, segment, true, leg.support);
    foot.q.copy(leg.frame);
    child(toe, foot, foot.q, 0, -0.042, 0.142);
    toe.q.copy(foot.q).multiply(twist.setFromAxisAngle(x.set(1, 0, 0), leg.toe));

    child(collar, chest, chest.q, s * 0.023, 0.2, 0.026);
    child(shoulder, chest, chest.q, s * (BODY.shoulder + (arm.outward || 0)), 0.173, 0.022);
    // The clavicle elevates on recovery and protracts during a long reach.
    axis.subVectors(arm.wrist, shoulder.at);
    const reach = clamp((axis.length() - 0.485) * 0.65, 0, 0.054);
    shoulder.at.addScaledVector(axis.normalize(), reach);
    axis.applyQuaternion(twist.copy(chest.q).invert());
    const lift = Math.max(0, axis.y) * 0.047;
    shoulder.at.addScaledVector(y.copy(up).applyQuaternion(chest.q), lift);
    collar.q.copy(chest.q).multiply(twist.setFromAxisAngle(z.set(0, 0, 1), lift * s * 5));
    limb(shoulder, elbow, wrist, arm.wrist, arm.pole, BODY.upper, BODY.lower, false);
    wrist.q.copy(elbow.q);
    if (arm.pronation) wrist.q.multiply(twist.setFromAxisAngle(y.copy(up), -s * arm.pronation));
    if (arm.hand) wrist.q.slerp(arm.hand, arm.amount ?? 1);
    forearm.at.lerpVectors(elbow.at, wrist.at, 0.5);
    // Swing–twist decomposition about the radius. Distribute pronation
    // down the forearm without transferring wrist flexion into the elbow.
    twist.copy(elbow.q).invert().multiply(wrist.q);
    const roll = Math.atan2(2 * twist.y * twist.w, twist.w ** 2 - twist.y ** 2);
    forearm.q.copy(elbow.q).multiply(twist.setFromAxisAngle(up, clamp(0.721 * roll, -1.37, 1.37)));
    if (wrist.digits) flexHand(wrist, s, arm.grip);
    else {
      child(fingers, wrist, wrist.q, 0, -0.094, 0);
      child(thumb, wrist, wrist.q, -s * 0.024, -0.049, 0.053);
      fingers.q.copy(wrist.q);
      thumb.q.copy(wrist.q);
    }
  }
  if (bones) {
    for (let j = 0; j < joints.length; j++) bones[j].matrixWorld.compose(joints[j].at, joints[j].q, unit);
  }
  return joints;
}
