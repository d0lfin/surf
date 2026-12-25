import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Group } from '../vendor/three/three.module.min.js';
import { board, leash } from '../src/scene/people/board.js';
import { RIDER_HEIGHT, breakAt } from '../src/break.js';
import { BASE, BODY, BONE_COUNT, SIDES, neutral, point, skeleton, solve } from '../src/scene/people/rig.js';
import { KITS, readPeople, person } from '../src/scene/people/model.js';
import { STRIDE, walk, warmUp, mount } from '../src/scene/people/beach.js';
import { DECK, paddle, ride, takeOff, exit, sitUp } from '../src/scene/people/water.js';
import { planCoast, promenade, voyage, beachClock, stepBehind } from '../src/scene/people/coast.js';
import { surface, waveRun, shotPhase, carve, ridePath, timing } from '../src/scene/people/swell.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, a + ' ≠ ' + b);
const bytes = gunzipSync(readFileSync(new URL('../data/people/surf.bin', import.meta.url)));
const shapes = readPeople(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const spot = {
  id: 'test',
  normal: 202,
  bottom: 'reef',
  side: 'left',
  exposure: 0.95,
  width: 166,
  x: 0,
  z: 78,
};
const w = breakAt(spot, { period: 10, height: 1.2, waveFrom: 202, wind: 2, windFrom: 25, tide: 0 });
const terrain = {
  coast: () => 0,
  road: () => -65,
  track: () => -79,
  distance: (x, z) => z,
  height: (x, z) => -0.106 * z,
};
const uniforms = {
  approach: { value: { x: 0, y: 1 } },
  deepLength: { value: w.deepLength },
  spotDetail: { value: 1 },
  noiseMap: { value: { image: { data: new Uint8Array(4), width: 1 } } },
};
const beach = planCoast(w, terrain, () => true);

test('both local meshes have a complete bind skeleton, normalised weights and lighter distant levels', () => {
  assert.throws(() => readPeople(new ArrayBuffer(16)), /версия/);
  assert.throws(() => readPeople(bytes.buffer.slice(0, bytes.length - 8)));
  for (const [i, shape] of shapes.entries()) {
    assert.equal(shape.bind.length, BONE_COUNT);
    assert.equal(shape.levels.length, 3);
    const [high, mid, far] = shape.levels.map(g => g.index.count);
    assert.ok(high > mid && mid > far);
    const influences = new Set();
    for (const g of shape.levels) {
      const { position, skinWeight, skinIndex, normal } = g.attributes;
      assert.ok(g.index.array.every(v => v < position.count));
      assert.ok(normal.array.every(Number.isFinite));
      for (let j = 0; j < position.count; ++j) {
        let sum = 0;
        for (let k = 0; k < 4; ++k) {
          const id = skinIndex.getComponent(j, k),
            weight = skinWeight.getComponent(j, k);
          assert.ok(id < BONE_COUNT);
          if (weight) influences.add(id);
          sum += weight;
        }
        near(sum, 1);
      }
    }
    assert.equal(influences.size, BONE_COUNT);
    const human = person(shapes, i);
    human.pose(neutral());
    let lo = Infinity,
      hi = -Infinity;
    const g = human.mesh.geometry,
      p = point();
    for (let j = 0; j < g.attributes.position.count; ++j) {
      human.mesh.getVertexPosition(j, p);
      lo = Math.min(lo, p.y);
      if (g.attributes.pigment.getX(j) === 0) hi = Math.max(hi, p.y);
    }
    near(lo, 0, 0.005);
    near(hi - lo, RIDER_HEIGHT, 0.014);
  }
});

test('different actors share each sculpt but retain separate poses and the same sole height', () => {
  const geometry = new Set();
  for (let id = 0; id < KITS.length; id++) {
    const a = person(shapes, id),
      b = person(shapes, id + KITS.length);
    a.pose(neutral());
    b.pose(paddle(0.47));
    assert.equal(a.mesh.geometry, b.mesh.geometry);
    assert.notEqual(a.mesh.skeleton, b.mesh.skeleton);
    assert.notEqual(a.mesh.material, b.mesh.material);
    assert.ok(a.joints[4].at.y > b.joints[4].at.y + 1);
    const g = a.mesh.geometry;
    geometry.add(g);
    const positions = g.attributes.position;
    assert.notDeepEqual(positions.array, shapes[1 - (id % 2)].levels[0].attributes.position.array);
    if (id >= 2)
      assert.ok(positions.array.some((p, i) => p !== shapes[id % 2].levels[0].attributes.position.array[i]));
    const v = point();
    let bottom = Infinity;
    for (let i = 0; i < positions.count; i++) {
      if (positions.getY(i) > 0.17) continue;
      a.mesh.getVertexPosition(i, v);
      bottom = Math.min(bottom, v.y);
    }
    near(bottom, 0, 0.005);
  }
  assert.equal(geometry.size, KITS.length);
});

// Check the solved joints at 120 Hz, including the transitions and opposite
// lead feet. Sudden elbow-pole or wrist flips are easy to miss in a still.
function continuous(span, sample) {
  let prev = skeleton(),
    current = skeleton();
  for (let n = 0; n <= Math.round(span * 120); ++n) {
    const t = n / 120;
    solve(current, sample(t));
    for (const b of BASE) {
      for (const [k, length] of [
        [1, BODY.upper],
        [2, BODY.lower],
        [7, BODY.segment],
        [8, BODY.segment],
      ]) {
        const end = k === 2 ? b + 4 : b + k + 1;
        near(current[b + k].at.distanceTo(current[end].at), length);
      }
    }
    for (const [j, joint] of current.entries()) {
      near(joint.q.lengthSq(), 1);
      if (n) {
        assert.ok(joint.q.angleTo(prev[j].q) < 0.55, 'joint ' + j + ' rotated abruptly at ' + t);
        assert.ok(joint.at.distanceTo(prev[j].at) < 0.105, 'joint ' + j + ' jumped at ' + t);
      }
    }
    [current, prev] = [prev, current];
  }
}

test('stride, warm-up, mounting and sitting keep elbows and knees continuous', () => {
  continuous(2, t => walk(t * 1.272, t).pose);
  continuous(17.7, t => warmUp(t));
  continuous(
    1.7,
    t => mount(walk(14.436, t, { carry: 1, depth: 0.74, lower: 1 }), 1, Math.min(1, t / 1.68), t).pose
  );
  continuous(2, t => sitUp(t, t / 2));
  continuous(2, t => paddle(t));
});

test('planted feet stay fixed on a straight path, a sloping turn and both lunges', () => {
  const sole = t => walk(STRIDE * t, t).pose.legs[0].ankle.add(point(0, 0, t * STRIDE));
  near(sole(0.16).distanceTo(sole(0.36)), 0);
  const onCurve = t => {
    const f = promenade(beach, terrain, t, 0);
    return f.pose.legs[0].ankle.applyQuaternion(f.orientation).add(f.position);
  };
  near(onCurve(8.22).distanceTo(onCurve(8.37)), 0);
  const left = warmUp(12.64),
    right = warmUp(15.51);
  assert.ok(left.pos.x > 0.2 && right.pos.x < -0.2);
  assert.ok(warmUp(0.92).arms[0].wrist.y > 1.75);
  assert.ok(warmUp(6.65).chest.angleTo(warmUp(7.84).chest) > 1.5);
  for (const [i, leg] of left.legs.entries()) near(leg.ankle.distanceTo(right.legs[i].ankle), 0);
});

test('the footprints follow the planted ankle and toes through the full beach circuit', () => {
  for (const carry of [0, 1]) {
    let count = 0;
    for (let t = 0; t < 40; t += 0.127) {
      const f = promenade(beach, terrain, t, carry);
      const mark = stepBehind(f.track, 0),
        last = stepBehind(f.track, 1);
      near(last.age - mark.age, 0.5);
      assert.equal(last.side, -mark.side);
      // Between heel strike and toe-off the ankle projects onto the footprint.
      if (mark.age < 0.12 || mark.age > 0.41) continue;
      const i = SIDES.indexOf(mark.side);
      const foot = solve(skeleton(), f.pose)[BASE[i] + 9];
      const p = foot.at.applyQuaternion(f.orientation).add(f.position);
      near(p.x, mark.x);
      near(p.z, mark.z);
      const forward = point(0, 0, 1).applyQuaternion(foot.q).applyQuaternion(f.orientation);
      near(Math.sin(Math.atan2(forward.x, forward.z) - mark.yaw), 0);
      count++;
    }
    assert.ok(count > 140);
  }
});

test('the board rolls from the hip to the water, then reaches the line-up and returns without a cut', () => {
  const at = t => voyage(beach, terrain, surface(w, t, uniforms, terrain), t, t);
  const start = at(beachClock('enter', beach));
  assert.ok(start.land && start.tilt.angleTo(neutral().hips) > 1.1);
  assert.ok(at(9).wade);
  const ready = at(16);
  near(ready.board.y, ready.water + 0.026, 0.001);
  assert.ok(ready.tilt.angleTo(neutral().hips) < 0.03);
  const swimming = at(beachClock('paddle', beach));
  assert.ok(swimming.paddling && swimming.position.z > start.position.z + 20);
  assert.ok(!at(beach.line + 2).paddling);
  for (const t of [17.68, beach.line, beach.length - 17.68, beach.length]) {
    const a = at(t - 0.0001),
      b = at(t + 0.0001);
    assert.ok(a.position.distanceTo(b.position) < 0.002);
    assert.ok(a.orientation.angleTo(b.orientation) < 0.01);
    assert.ok(a.pose.pos.distanceTo(b.pose.pos) < 0.002);
  }
});

test('paddling alternates a submerged pull and a high recovery with head above the nose', () => {
  for (const t of [0.1, 0.2, 0.3, 0.4]) {
    const a = paddle(t, 1),
      b = paddle(t + 0.5, 1);
    assert.ok(a.arms[0].wrist.y < 0 && a.arms[1].wrist.y > 0);
    near(a.arms[0].wrist.y, b.arms[1].wrist.y);
    near(a.arms[0].wrist.x, -b.arms[1].wrist.x);
    assert.ok(solve(skeleton(), a)[4].at.y > 0.24);
  }
  assert.ok(paddle(0.12, 1).arms[0].wrist.z > paddle(0.4, 1).arms[0].wrist.z + 0.5);
  assert.ok(sitUp(1, 1).legs.every(l => Math.abs(l.ankle.x) > 0.26 && l.ankle.y < 0));
});

test('regular and goofy transfers put both palms, then both soles on the actual skinned deck contacts', () => {
  for (const lead of [-1, 1]) {
    const take = t => takeOff(t, lead, paddle(t, 0.958), ride(t, Math.sin(t), lead));
    continuous(1, take);
    for (const variant of [0, 1]) {
      const h = person(shapes, variant);
      for (const [t, hands] of [
        [0.27, true],
        [0.45, true],
        [0.55, true],
        [0.77, false],
        [1, false],
      ]) {
        const pose = take(t);
        h.pose(pose);
        const g = h.mesh.geometry,
          p = point();
        for (const [i, b] of BASE.entries()) {
          const j = b + (hands ? 4 : 9);
          const target = hands ? pose.arms[i].wrist : pose.legs[i].ankle;
          near(h.joints[j].at.distanceTo(target), 0);
          let bottom = Infinity;
          for (let index = 0; index < g.attributes.skinIndex.count; ++index) {
            if (g.attributes.skinIndex.getX(index) !== j) continue;
            h.mesh.getVertexPosition(index, p);
            if (Math.abs(p.x) < 0.21) bottom = Math.min(bottom, p.y);
          }
          near(bottom, DECK, 0.017);
        }
      }
    }
    const a = ride(0.3, -0.88, lead),
      b = ride(1.7, 0.74, lead);
    assert.ok(a.head.angleTo(b.head) > 0.25);
    for (const [i, leg] of a.legs.entries()) near(leg.ankle.distanceTo(b.legs[i].ankle), 0);
  }
});

test('a fall rolls sideways, a jump rises first, both separate from the board and resurface', () => {
  for (const lead of [-1, 1]) {
    const run = (t, fall) => exit(t, lead, fall, ride(t, 0.54, lead));
    for (const fall of [true, false]) {
      continuous(2.2, t => run(t - 0.6, fall).pose);
      const air = run(0.27, fall),
        swim = run(1.44, fall);
      assert.ok(air.splash < 0 && swim.splash > 0);
      assert.ok(swim.pose.pos.distanceTo(swim.board) > 1.5);
      assert.ok(solve(skeleton(), swim.pose)[4].at.y > 0);
    }
    const guarded = solve(skeleton(), run(0.348, true).pose);
    for (const b of BASE) {
      const wrist = guarded[b + 4].at;
      assert.ok(wrist.distanceTo(guarded[4].at) < 0.152);
    }
    assert.ok(run(0.21, false).pose.pos.y > run(0.21, true).pose.pos.y + 0.47);
    assert.ok(run(0.36, true).pose.chest.angleTo(run(0.36, false).pose.chest) > 1);
  }
});

test('carving loads the inside rail and the gaze anticipates both changes of direction', () => {
  const { start, duration, release } = timing(w);
  const a = surface(w, 0, uniforms, terrain);
  for (const side of [-1, 1]) {
    let left = 0,
      right = 0,
      ahead = 0;
    for (let age = start + 1.15 * duration; age < release - 0.6; age += 1 / 60) {
      const sea = { ...a, cycle: age / w.period };
      const { x, z, turn, look, heading } = carve(w, age, 0, side);
      const rider = waveRun(w, sea, age, 0, side, 1);
      const flat = sea.align(sea.world(x, z), heading + Math.atan2(sea.n.x, sea.n.z), 0, -0.031);
      const normal = point(0, 1, 0).applyQuaternion(rider.orientation).applyQuaternion(flat.invert());
      near(Math.asin(normal.x), turn * (0.161 + 0.113 * w.steep));
      if (turn < -0.18) left++;
      if (turn > 0.18) right++;
      if (Math.sign(turn) !== Math.sign(look) && Math.abs(look) > 0.08) ahead++;
    }
    assert.ok(left > 4 && right > 4 && ahead > 0);
  }
});

test('camera seeks select the requested action without changing the wave or weather', () => {
  const baseline = { ...w };
  for (const cycle of [-2.7, 0.2, 9.3, 124.87]) {
    for (const name of ['rise', 'ride', 'fall', 'jump']) {
      const phaseOffset = shotPhase(w, name, cycle);
      const wave = Math.round(phaseOffset);
      const age = (phaseOffset - wave) * w.period;
      const { start, duration, release } = timing(w);
      if (name === 'rise') assert.ok(age < start);
      if (name === 'ride') assert.ok(age > start + duration && age < release);
      if (name === 'fall' || name === 'jump') {
        assert.equal(wave % 2 === 0, name === 'fall');
        near(release - age, 2.15);
      }
      const sea = surface({ ...w, phaseOffset }, 0, uniforms, terrain);
      const m = waveRun(w, sea, 0, wave, -1, 1);
      assert.ok(Math.abs(m.position.y - sea.sample(m.position.x, m.position.z)) < 0.04);
      // The slow board must not reverse just before the wave catches it.
      for (let t = -0.6 * w.period; t < start - 0.07; t += 0.05) {
        const a = ridePath(w, t, wave, -1),
          b = ridePath(w, t + 0.05, wave, -1);
        assert.ok(b.z < a.z);
      }
    }
  }
  assert.deepEqual(w, baseline);
});

test('orbiting then zooming preserves the angle and stops on a repeatable frame', async () => {
  const { Viewport } = await import('../src/scene/camera.js');
  const target = { x: 123, z: 42, range: 5.1, yaw: 0.44, pitch: 0.673 };
  const camera = Object.assign(Object.create(Viewport.prototype), {
    width: 900,
    height: 600,
    view: { ...target },
    target: { ...target },
    events: { tracking: () => true, minRange: () => 2.45, redraw: () => {}, zoom: () => {} },
  });
  camera.zoom(0.71);
  for (let i = 0; i < 128; ++i) if (!camera.step(16 * i)) break;
  assert.equal(camera.target.pitch, target.pitch);
  near(camera.view.range, 3.621);
  assert.deepEqual(camera.view, camera.target);
  const still = { ...camera.view };
  assert.equal(camera.step(5000), false);
  assert.deepEqual(camera.view, still);
});

test('the leash remains attached from ankle to tail through immersion and take-off', () => {
  const parent = new Group(),
    cord = leash(parent),
    deck = board(0);
  const [strap, line] = parent.children;
  const joints = skeleton();
  const vertices = line.geometry.attributes.position;
  const center = first => {
    const v = point();
    for (let i = 0; i < 5; i++) v.add(point().fromBufferAttribute(vertices, first + i));
    return v.multiplyScalar(0.2);
  };
  for (const lead of [-1, 1]) {
    const stand = ride(0, 0.54, lead);
    const stroke = paddle(0.24);
    for (let n = 0; n < 40; n++) {
      const t = n / 39;
      const poses = [
        { pose: sitUp(t, t) },
        { pose: takeOff(t, lead, stroke, stand) },
        exit(t * 2 - 0.5, lead, true, stand),
        exit(t * 2 - 0.5, lead, false, stand),
      ];
      for (const f of poses) {
        solve(joints, f.pose);
        deck.set(f.board || point(), f.tilt || neutral().hips, 0, joints);
        cord.update(joints, deck.mesh, lead, t, f);
        const start = center(0).sub(strap.position).applyQuaternion(strap.quaternion.clone().invert());
        near(start.distanceTo(point(-0.042 * lead, 0.009, -0.012)), 0);
        const local = p => p.sub(deck.mesh.position).applyQuaternion(deck.mesh.quaternion.clone().invert());
        const tail = local(center(vertices.count - 5));
        near(tail.distanceTo(point(0, 0.044, -0.861)), 0);
        assert.ok(local(center(vertices.count - 10)).y > 0.045);
        let length = 0,
          prev = center(0);
        for (let i = 5; i < vertices.count; i += 5) {
          const p = center(i);
          length += p.distanceTo(prev);
          prev = p;
        }
        assert.ok(length > 1.86 && length < (f.splash > -0.1 ? 2.84 : 2.08));
      }
    }
  }
});
