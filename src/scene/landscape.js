import * as T from '../../vendor/three/three.module.min.js';
import { randomSeed } from './common.js';
import { paintedMaterial } from './light.js';
import { transport } from './transport.js';
import { buildings } from './buildings.js';
import { prefab } from './prefabs.js';

function contains(p, x, z) {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    if (p[i + 1] > z !== p[j + 1] > z && x < p[i] + ((z - p[i + 1]) * (p[j] - p[i])) / (p[j + 1] - p[i + 1]))
      inside = !inside;
  }
  return inside;
}

export function scatter(data, install) {
  const rand = randomSeed(24943);
  const { map, coast, height, surface, distance, canopy } = data;
  const random = (a, b) => a + rand() * (b - a);
  const variant = n => Math.floor(rand() * n);
  function onGround(kind, i, x, z, angle = 0, kx = 1, ky = 1, kz = 1, dy = 0) {
    install(kind, i, x, height(x, z) + dy, z, angle, kx, ky, kz);
  }
  // Masks are applied at survey time. Each packed point is a canopy
  // maximum or an inferred crown in a gap with vegetation in the optical data.
  for (let j = 0; j < canopy.length; j += 3) {
    const x = canopy[j] / 2,
      z = canopy[j + 1] / 2,
      flags = canopy[j + 2];
    const h = (flags & 127) * 0.25,
      palm = (flags & 128) !== 0;
    const width = (palm ? 0.53 + 0.036 * h : 0.41 + 0.068 * h) * random(0.87, 1.16);
    onGround(
      palm ? 'palm' : 'tree',
      variant(5),
      x,
      z,
      random(0, 6.28),
      width,
      h / (palm ? 15.1 : 11),
      width * random(0.83, 1.08),
      -0.084
    );
    const scrub = z > 300 && x > 2230 && x < 2342;
    if (z > -390 && (palm || scrub || rand() < 0.39)) {
      const px = x + random(-1, 1),
        pz = z + random(-1, 1),
        size = scrub ? random(1.35, 2.1) : random(0.52, 1.45);
      if (distance(px, pz) < -1 && Math.abs(surface(px, pz)) < 0.4)
        onGround('bush', variant(5), px, pz, random(0, 6.28), size, size, size, -0.1);
    }
  }

  // Model only mapped platforms and revetments. The individual blocks
  // illustrate their material; there is no procedural line of boulders.
  for (const ring of map.rocks) {
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity;
    for (let i = 0; i < ring.length; i += 2) {
      x0 = Math.min(x0, ring[i]);
      x1 = Math.max(x1, ring[i]);
      z0 = Math.min(z0, ring[i + 1]);
      z1 = Math.max(z1, ring[i + 1]);
    }
    const grid = 2.45;
    for (let cx = x0; cx < x1; cx += grid)
      for (let cz = z0; cz < z1; cz += grid) {
        const x = cx + rand() * grid,
          z = cz + rand() * grid;
        if (!contains(ring, x, z) || map.rockHoles.some(p => contains(p, x, z))) continue;
        const wall = map.walls.some(p => contains(p, x, z));
        const d = distance(x, z);
        if (x > 2230 && x < 2346 && z > 300 && d < -1.5) {
          const slab = random(1.65, 3.64);
          install(
            'shelf',
            variant(6),
            x,
            height(x, z) - 0.22,
            z,
            random(0.11, 0.68),
            slab * 1.37,
            random(0.51, 1.37),
            slab * 0.74
          );
          continue;
        }
        const ledge = !wall && d > 3.2;
        // The entire optical footprint colours the water. Only the small
        // outcrops visible within it rise persistently above the surface.
        const awash = ledge && !map.exposed?.some(p => contains(p, x, z));
        if (awash && rand() < 0.72) continue;
        const r = random(1.02, 2.46) * (wall ? 0.78 : ledge ? 1.32 : 1);
        const angle = wall ? random(0, 6.28) : 0.3 * Math.sin(x / 86) + random(-0.88, 0.88);
        const y = ledge ? (awash ? -0.44 : -0.09) : Math.max(-0.17, height(x, z) - 0.16 * r);
        const lift = wall
          ? random(0.67, 0.99)
          : ledge
            ? awash
              ? random(0.063, 0.194)
              : random(0.2, 0.48)
            : random(0.28, 0.8);
        install('rock', variant(8), x, y, z, angle, r * random(1.18, 1.48), r * lift, r * random(0.68, 1.14));
        if (!ledge && rand() < 0.7) {
          const px = x + random(-1.6, 1.6),
            pz = z + random(-1.6, 1.6);
          if (surface(px, pz) < -0.3) {
            const s = random(0.34, 1.13);
            install(
              'stone',
              variant(5),
              px,
              Math.max(-0.13, height(px, pz)),
              pz,
              angle + 1.1,
              s,
              s * 0.65,
              s
            );
          }
        }
      }
  }
  // Temporary beach activity stays within the actual dry sand. Denser rows
  // of parasols are characteristic of the broad part of Kabalana.
  const occupied = [];
  function sand(x, z, r) {
    if (surface(x, z) < 0.68 || distance(x, z) > -r - 1.5) return false;
    if (occupied.some(([a, b, s]) => (x - a) ** 2 + (z - b) ** 2 < (s + r) ** 2)) return false;
    occupied.push([x, z, r]);
    return true;
  }
  const tangent = x => -Math.atan((coast(x + 10) - coast(x - 10)) / 20);
  for (const [x0, count, depth, tone] of [
    [-1486, 13, 17, 3],
    [-1447, 7, 23, 3],
    [-1320, 8, 11, 0],
    [-1237, 8, 18, 1],
    [-1197, 14, 26, 3],
    [-1152, 10, 35, 2],
    [-1114, 8, 20, 1],
    [-225, 4, 13, 3],
    [-150, 6, 12, 1],
    [3492, 7, 14, 3],
  ]) {
    for (let j = 0; j < count; j++) {
      const x = x0 + j * 3.7,
        z = coast(x) - depth + random(-0.45, 0.45);
      if (sand(x, z, 1.7)) onGround('parasol', tone, x, z, tangent(x));
    }
  }
  for (const x of [-3395, -2725, -1815, -1421, -1091, -206, 264, 1819, 2140, 3157, 3520, 4420, 4852]) {
    const z = coast(x) - 8.5;
    if (sand(x, z, 4)) onGround('boat', 0, x, z, tangent(x) + 0.22, 1, 1, 1, -0.14);
  }
}

export function landscape(data, uniforms, low) {
  const root = new T.Group(),
    staticRoot = new T.Group();
  const solid = paintedMaterial(uniforms);
  const foliage = paintedMaterial(uniforms, { FOLIAGE: 1 });
  const granite = paintedMaterial(uniforms, { STONE: 1 });
  const vehicles = transport(data, uniforms, solid);
  const town = buildings(data, uniforms);
  staticRoot.add(town.root);
  const referenceHeight = { tank: 42, mast: 37, clock: 8.5 };
  for (const { kind, x, z, height, roof } of data.map.towers || []) {
    const tower = new T.Mesh(prefab(kind, roof), solid);
    tower.scale.y = height / referenceHeight[kind];
    tower.position.set(x, data.height(x, z) + (kind === 'clock' ? 0.13 : 0), z);
    tower.rotation.y = kind === 'clock' ? -0.41 : 0;
    staticRoot.add(tower);
  }
  root.add(staticRoot, vehicles.infrastructure);
  const cells = new Map();
  const access = beachAccess(data);
  const matrix = new T.Object3D();
  function place(kind, variant, x, y, z, angle, sx, sy, sz) {
    if (!Number.isFinite(x + y + z + angle)) return;
    access.add(kind, variant, x, y, z, angle, sx, sy, sz);
    const id = Math.floor(x / 240) + 1000 * Math.floor(z / 240);
    if (!cells.has(id)) cells.set(id, { x, z, items: [] });
    matrix.position.set(x, y, z);
    matrix.rotation.set(0, angle, 0);
    matrix.scale.set(sx, sy, sz);
    matrix.updateMatrix();
    cells.get(id).items.push({ kind, variant, x, z, matrix: matrix.matrix.clone() });
  }
  scatter(data, place);
  const pools = new Map();
  let lastYaw = -100,
    lastPitch = -100,
    lastQuality = -1;
  const frustum = new T.Frustum(),
    pv = new T.Matrix4(),
    sphere = new T.Sphere();
  const lasts = new T.Vector3(1e7, 0, 1e7);
  const limits = {
    bush: 184,
    boat: 472,
    parasol: 664,
    palm: 1600,
    tree: 2130,
    stone: 268,
    rock: 1720,
    shelf: 1720,
  };
  function update(camera, v, t, moving = false, economy = false) {
    if (!root.visible) return;
    vehicles.update(v, t);
    const eye = camera.position;
    const quality = moving ? 2 : Number(economy);
    if (
      lastQuality === quality &&
      lasts.distanceTo(eye) < Math.min(180, 23 + 0.084 * v.range) &&
      Math.abs(v.yaw - lastYaw) < 0.11 &&
      Math.abs(v.pitch - lastPitch) < 0.09
    )
      return;
    lastYaw = v.yaw;
    lastPitch = v.pitch;
    lastQuality = quality;
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pv);
    town.update(v, frustum, moving);
    sphere.radius = (economy ? 24 : 43) + 0.18 * v.range;
    lasts.copy(eye);
    const batches = new Map();

    for (const cell of cells.values()) {
      if (Math.hypot(cell.x - v.x, cell.z - v.z) > Math.max(1290, Math.min(4500, v.range * 2.84 + 420)))
        continue;
      for (const item of cell.items) {
        let { x, z, kind, variant } = item;
        sphere.center.set(x, 7, z);
        if (!frustum.intersectsSphere(sphere)) continue;
        const radius = Math.hypot(x - v.x, z - v.z);
        if (radius > Math.max(470 + v.range * 2.7, 1.65 * v.range)) continue;
        const metric = radius * (economy ? 1.77 : 0.76) + v.range * 0.32;
        if (metric > limits[kind]) continue;
        if (low && radius > 777 + v.range * 1.35) continue;
        let detail = 0;
        if (kind === 'tree' || kind === 'palm') {
          if (metric > 1150 && (item.variant === 3 || (moving && item.variant > 1))) continue;
          detail = moving || metric > 480 ? -1 : metric < 105 ? 2 : metric < 249 ? 1 : 0;
        } else if (kind === 'rock' || kind === 'shelf') {
          detail = !moving && metric < 182 ? 1 : 0;
        } else if (moving) continue;
        const geom = prefab(kind === 'stone' ? 'rock' : kind, variant, detail);
        if (!batches.has(geom)) {
          const plant = kind === 'palm' || kind === 'bush' || kind === 'tree';
          const stone = kind === 'rock' || kind === 'stone' || kind === 'shelf';
          const material = plant ? foliage : stone ? granite : solid;
          batches.set(geom, { material, instances: [] });
        }
        batches.get(geom).instances.push(item.matrix);
      }
    }
    for (const batch of pools.values()) batch.visible = false;
    for (const [geom, { material, instances }] of batches) {
      let batch = pools.get(geom);
      if (!batch || batch.instanceMatrix.count < instances.length) {
        if (batch) {
          staticRoot.remove(batch);
          batch.dispose();
        }
        const cap = Math.max(16, 2 ** Math.ceil(Math.log2(instances.length * 1.06)));
        batch = new T.InstancedMesh(geom, material, cap);
        batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
        batch.frustumCulled = false;
        batch.matrixAutoUpdate = false;
        pools.set(geom, batch);
        staticRoot.add(batch);
      }
      batch.visible = true;
      batch.count = instances.length;
      instances.forEach((m, i) => batch.setMatrixAt(i, m));
      batch.instanceMatrix.needsUpdate = true;
    }
  }
  return { root, staticRoot, traffic: vehicles.traffic, update, clear: access.clear };
}

// Index only obstacles close enough to obstruct a walker or a launch.
// The same seeded rocks that are rendered are used to choose the access.
export function beachAccess(data) {
  const zones = new Map();
  const footprints = {
    boat: 4.7,
    parasol: 1.55,
    palm: 1.3,
    tree: 1.8,
    bush: 1.4,
  };
  function add(kind, variant, x, y, z, angle, sx, sy, sz) {
    if (Math.abs(data.coast(x) - z) > 32) return;
    const radius = kind === 'rock' || kind === 'shelf' ? Math.max(sx, sz) * 1.12 : (footprints[kind] ?? 1);
    const cell = Math.floor(x / 16);
    if (!zones.has(cell)) zones.set(cell, []);
    zones.get(cell).push({ x, z, radius });
  }
  // Contours in the survey are in half-metre coordinates. Reserve the
  // actual waterfront buildings too, including verandas near the sand.
  for (const building of data.map.buildings) {
    let x0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      z1 = -Infinity;
    for (let j = 3; j < building.length; j += 2) {
      const x = building[j] / 2,
        z = building[j + 1] / 2;
      x0 = Math.min(x0, x);
      z0 = Math.min(z0, z);
      x1 = Math.max(x1, x);
      z1 = Math.max(z1, z);
    }
    if (z1 < data.coast((x0 + x1) / 2) - 48) continue;
    for (let cell = Math.floor(x0 / 16); cell <= Math.floor(x1 / 16); cell++) {
      if (!zones.has(cell)) zones.set(cell, []);
      zones.get(cell).push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2 });
    }
  }
  function clear(x, z, r = 1.3) {
    const cell = Math.floor(x / 16);
    for (let i = cell - 1; i <= cell + 1; i++) {
      const items = zones.get(i);
      if (
        items?.some(p =>
          p.radius
            ? (p.x - x) ** 2 + (p.z - z) ** 2 < (p.radius + r) ** 2
            : Math.abs(x - p.x) < p.hx + r && Math.abs(z - p.z) < p.hz + r
        )
      )
        return false;
    }
    return true;
  }
  return { add, clear };
}
