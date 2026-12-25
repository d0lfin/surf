import * as T from '../../vendor/three/three.module.min.js';
import { DEG, clamp, smooth, wrap } from '../geo.js';
import { KITS, person } from './people/model.js';
import { board, leash } from './people/board.js';
import { droplets, shadow, sandPrints } from './people/effects.js';
import { BASE, point as v, rotation as q, offset } from './people/rig.js';
import { paddle, seated } from './people/water.js';
import { surface, waveRun, shoreShot } from './people/swell.js';
import { planCoast, promenade, stretching, voyage, beachClock, otherPeak } from './people/coast.js';

export { BODY } from './people/rig.js';

function performer(parent, shapes, variant, u, onBeach = false, extras = true) {
  const root = new T.Group();
  parent.add(root);
  const human = person(shapes, variant);
  const skin = new T.Color(KITS[variant % KITS.length][0]).convertLinearToSRGB();
  const deck = board(variant);
  root.add(human.mesh, deck.mesh);
  const strap = extras && leash(root);
  const spray = extras && droplets(root, u);
  const shade = onBeach && shadow(root, u);
  function show(motion, t, distance, lead, terrain) {
    root.visible = true;
    root.position.copy(motion.position);
    root.quaternion.copy(motion.orientation);
    const lod = distance < 14 ? 0 : distance < 56 ? 1 : 2;
    human.pose(motion.pose, lod, motion.wet ?? 0, t, motion.splash);
    motion.joints = human.joints;
    motion.skin = skin;
    deck.set(motion.board, motion.tilt, lod, human.joints);
    if (strap) {
      const connected = deck.mesh.visible && !motion.loose && distance < 25;
      strap.show(connected);
      if (connected) strap.update(human.joints, deck.mesh, lead, t, motion);
      spray(motion, human.joints, distance < 44);
    }
    if (shade) {
      shade.mesh.visible = !!motion.land && distance < 84;
      if (shade.mesh.visible) shade.update(human.joints, deck.mesh, terrain);
    }
  }
  return { root, show };
}

// Surfers watch the sets from the shoulder. A few swim along the outside
// channel instead of waiting astride a stationary board.
export function lineUp(u, shapes, terrain, clear) {
  const root = new T.Group();
  const day = new T.HemisphereLight(0xfff8ea, 0x93bdc7, 1.52);
  const sun = new T.DirectionalLight(0xffeed9, 2.4);
  root.add(day, sun);
  const actors = [];
  function actor(id, land = false, extras = true) {
    const item = performer(root, shapes, id, u, land, extras);
    actors.push(item);
    return item;
  }
  const riders = Array.from({ length: 8 }, (_, i) => actor(i));
  const companions = Array.from({ length: 3 }, (_, i) => actor(i + 3, false, false));
  const waiting = Array.from({ length: 16 }, (_, i) => actor(i + 2, false, false));
  const beach = [actor(2, true), actor(5, true), actor(1, true), actor(0, true)];
  const prints = sandPrints(root, terrain, u);
  const handover = { eye: v(), next: v(), fade: 0 };
  const views = [null, null];
  function waterMarks(second) {
    const run = views[Number(second)];
    const { trail, leftTouch, rightTouch, landing, immersed, skinTone } = u;
    trail.value.w = leftTouch.value.w = rightTouch.value.w = landing.value.w = 0;
    if (!run || run.land) return;
    const world = p => p.clone().applyQuaternion(run.orientation).add(run.position);
    if (!run.wade && run.board) {
      const centre = world(run.board);
      const dir = v(0, 0, 1).applyQuaternion(run.tilt).applyQuaternion(run.orientation);
      const power = run.paddling ? 0.33 : 0.086 + 0.89 * (run.spray ?? 0);
      trail.value.set(centre.x, centre.z, Math.atan2(dir.x, dir.z), power);
    }
    const age = run.splash;
    if (age > -0.12 && age < 1.38) {
      const hit = world(run.hit);
      landing.value.set(
        hit.x,
        hit.z,
        0.29 + 0.93 * Math.max(0, age),
        smooth(-0.12, 0.09, age) * (1 - smooth(0.25, 1.38, age))
      );
    }
    if (!run.joints || (!run.wade && !run.paddling && !(age > 0.63))) return;
    skinTone.value.copy(run.skin);
    for (let i = 0; i < 2; ++i) {
      const base = BASE[i] + (run.wade ? 7 : 1);
      const upper = run.joints[base],
        hinge = run.joints[base + 1];
      const end = run.joints[base + (run.wade ? 2 : 3)];
      const tip = run.wade ? offset(end.at, end.q, 0, -0.045, 0.149) : offset(end.at, end.q, 0, -0.139, 0);
      const at = world(end.at);
      const depth = (run.water ?? 0) - end.at.y;
      const strength = run.wade ? 0.59 : 0.77;
      const touch = i ? rightTouch : leftTouch;
      touch.value.set(at.x, at.z, 0.136 + 0.17 * clamp(depth * 3.5), strength * smooth(-0.11, 0.03, depth));
      const put = (j, p, r) => immersed.value[4 * i + j].set(p.x, p.y, p.z, r);
      put(0, world(upper.at), run.wade ? 0.092 : 0.056);
      put(1, world(hinge.at), run.wade ? 0.061 : 0.042);
      put(2, at, run.wade ? 0.04 : 0.029);
      put(3, world(tip), run.wade ? 0.047 : 0.041);
    }
  }
  const centre = v();
  let zone, station;
  function location(w) {
    // The route stays on the map while the waiting group moves with the
    // peak. Keep their combined displacement below a metre over the 60 m
    // around the break, including rotation when the forecast changes.
    if (
      !zone ||
      station.id !== w.id ||
      Math.hypot(w.x - station.x, w.z - station.z) + 60 * DEG * Math.abs(w.from - station.from) > 1 ||
      Math.abs(w.length - station.length) > 4
    ) {
      zone = planCoast(w, terrain, clear);
      station = w;
    }
    return zone;
  }
  let clockOffset = 0;
  function seek(w, name, t) {
    if (shoreShot(name)) clockOffset = beachClock(name, location(w)) - t;
  }

  function update(w, t, view, enabled, options, economy) {
    const range = view.range;
    root.visible = enabled && w?.surfers > 0 && range < 470;
    const { eye, next } = handover;
    handover.fade = 0;
    eye.set(0, 0, 0);
    next.set(0, 0, 0);
    views.fill(null);
    if (!root.visible) return handover;
    day.intensity = u.day.value * 1.68 + 0.54;
    sun.intensity = u.day.value * 2.48;
    sun.position.copy(u.sun.value).multiplyScalar(15);
    for (const actor of actors) actor.root.visible = false;
    prints.reset();
    const sea = surface(w, t, u, terrain);
    const side = w.side === 'right' ? 1 : -1;
    const count = w.surfers;
    const active = location(w);
    const clock = t + clockOffset;
    const shot = options.shot;
    const selected = options.follow && shoreShot(shot);
    const base = v(w.x, 0, w.z);
    const visit = Math.max(91, range * 2.52);
    centre.set(view.x, 0, view.z);
    const distance = at => Math.max(range, at.distanceTo(centre));
    const show = (actor, motion, lead) => {
      const d = distance(motion.position);
      const detail = economy && motion !== views[0] ? Math.max(14, d) : d;
      if (d < visit) actor.show(motion, t, detail, lead, terrain);
      if (motion.track && d < 29) prints.add(motion.track);
    };
    const trip = voyage(active, terrain, sea, t, clock);
    if (selected && (shot === 'enter' || shot === 'paddle')) {
      eye.subVectors(trip.eye, base);
      centre.copy(trip.position);
      views[0] = trip;
    }
    if (
      (selected && (shot === 'walk' || shot === 'warm')) ||
      Math.hypot(active.x - centre.x, active.z - centre.z) < visit + 20
    ) {
      const stroll = promenade(active, terrain, clock, 0);
      const carrier = promenade(active, terrain, clock, -1);
      const stretch = stretching(active, terrain, clock);
      if (selected && (shot === 'walk' || shot === 'warm')) {
        const focus = shot === 'warm' ? stretch : stroll;
        views[0] = focus;
        eye.subVectors(focus.eye, base);
        centre.copy(focus.position);
      }
      show(beach[0], stroll, 1);
      show(beach[1], carrier, 1);
      show(beach[2], stretch, 1);
    }
    show(beach[3], trip, -1);

    const k = Math.floor(sea.cycle),
      f = sea.cycle - k;
    if (!selected) handover.fade = count > 1 ? smooth(0.444, 0.556, f) : Number(f >= 0.5);
    for (let wave = k - 1; wave <= k + 2; wave++) {
      const phase = sea.cycle - wave;
      if (phase < -0.93 || phase > 1.22) continue;
      if (count === 1 && wave !== (f < 0.5 ? k : k + 1)) continue;
      if ((wave === k - 1 && count < 3) || (wave === k + 2 && count < 4)) continue;
      const i = wrap(wave, 8);
      const lead = (i % 4 < 2 ? -1 : 1) * side;
      const run = waveRun(w, sea, t, wave, side, lead);
      const at = run.position;
      if (terrain.distance(at.x, at.z) < 3) continue;
      if (!selected && (wave === k || wave === k + 1)) {
        const focus = wave === k ? eye : next;
        focus.subVectors(run.eye, base);
        views[wave === k ? 0 : 1] = run;
      }
      // Both actors in the camera dissolve need the close mesh, even
      // when the wave they are riding is one wavelength away from focus.
      const tracked = options.follow && !selected && Math.abs(phase) < 0.56;
      if (tracked) riders[i].show(run, t, range, lead, terrain);
      else show(riders[i], run, lead);
      if (w.side === 'both' && count >= 3 && phase > -0.52 && phase < 0.87) {
        const other = waveRun(w, sea, t, wave, 1, -lead, otherPeak(w));
        if (terrain.distance(other.position.x, other.position.z) > 4)
          show(companions[wrap(wave, 3)], other, -lead);
      }
    }
    waiting.forEach((actor, i) => {
      if (i >= 3 * count + 1 || !active.crowd[i]) return;
      const { x: a, z: b, moving } = active.crowd[i];
      const time = t + i * 2.163;
      const angle = moving ? time * 0.383 : time * 0.134;
      const x = a + (moving ? 2.45 * Math.cos(angle) : 0.428 * Math.sin(angle));
      const z = b + (moving ? 3.57 * Math.sin(angle) : 0.517 * Math.cos(time * 0.51));
      const position = sea.world(x, z);
      if (distance(position) > visit || terrain.distance(position.x, position.z) < 4) return;
      const yaw =
        Math.atan2(sea.n.x, sea.n.z) +
        (moving ? Math.atan2(-2.45 * Math.sin(angle), 3.57 * Math.cos(angle)) : 0.71 * Math.cos(angle));
      const orientation = sea.align(
        position,
        yaw,
        0.044 * Math.sin(time * 3.4),
        moving ? 0 : -0.096,
        moving ? 0.016 : -0.028
      );
      const pose = moving ? paddle(time, 0.652) : seated(t, i);
      show(actor, { position, orientation, pose, wet: 1, board: v(), tilt: q() }, 1);
    });
    return handover;
  }
  return { root, update, location, seek, waterMarks };
}
