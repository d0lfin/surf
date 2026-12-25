import * as T from '../../vendor/three/three.module.min.js';
import { randomSeed } from './common.js';
import { DEG, clamp } from '../geo.js';
import { paintedMaterial } from './light.js';
import { transport } from './transport.js';
import { prefab } from './prefabs.js';

// Order of the bays and façades is geographic. Architecture and street
// furniture illustrate the coast and are not an inventory of businesses.
const villages = [-3930, -2897, -2101, -1392, -1246, -870, -109, 245, 877, 1464, 1939, 3100, 3478, 4100, 4810];
function scatter(data, ctx, install) {
  const rand = randomSeed(24943);
  const { map, coast, road, track, height, distance } = data;
  const min = -4650,
    max = 5430;
  const random = (a, b) => a + rand() * (b - a);
  const variant = n => Math.floor(rand() * n);
  const taken = new Map();
  function reserve(x, z, w, d) {
    for (let i = Math.floor((x - w) / 32); i <= Math.floor((x + w) / 32); i++) {
      for (let j = Math.floor((z - d) / 32); j <= Math.floor((z + d) / 32); j++) {
        const key = i + 1000 * j;
        if (!taken.has(key)) taken.set(key, []);
        taken.get(key).push([x, z, w, d]);
      }
    }
  }
  function free(x, z, r) {
    const near = taken.get(Math.floor(x / 32) + 1000 * Math.floor(z / 32));
    return !near || near.every(([a, b, w, d]) => Math.abs(a - x) > w + r || Math.abs(b - z) > d + r);
  }
  function inWay(x, z, margin = 0) {
    return Math.abs(road(x) - z) < 5.4 + margin || Math.abs(track(x) - z) < 2.78 + margin;
  }
  function onGround(kind, i, x, z, angle = 0, kx = 1, ky = 1, kz = 1, dy = 0) {
    install(kind, i, x, height(x, z) + dy, z, angle, kx, ky, kz);
  }
  function plant(kind, i, x, z, h) {
    const unit = kind === 'tree' ? 11 : kind === 'palm' ? 13 : 1.65;
    const k = h / unit;
    onGround(kind, i, x, z, random(0, 6.28), k, k, k, -0.09);
  }
  function shade(x, z, r) {
    ctx.fillStyle = 'rgba(12,48,42,.35)';
    ctx.beginPath();
    ctx.ellipse(x + r * 0.51, z - r * 0.94, r, r * 0.79, -0.56, 0, 2 * Math.PI);
    ctx.fill();
  }
  function beachTangent(x) {
    return -Math.atan((coast(x + 10) - coast(x - 10)) * 0.05);
  }
  // Place detailed guesthouses and small surf shacks on the wider beaches.
  // Leave the actual water, the highway and train tracks unobstructed.
  for (const [j, centre] of villages.entries()) {
    if (!Number.isFinite(coast(centre))) continue;
    const dir = beachTangent(centre);
    for (const [dx, kind, r] of [
      [0, 'villa', 8],
      [17, 'boards', 6.9],
    ]) {
      const x = centre + dx,
        z = coast(x) - 28;
      if (inWay(x, z, 7) || distance(x, z) > -18 || z < road(x) + 8) continue;
      reserve(x, z, r + 1.9, 6.1);
      onGround(kind, 0, x, z, dir, 1, 1, 1, -0.1);
      const n = kind === 'villa' ? 5 : 4;
      for (let i = 0; i < n; i++) {
        const px = x + (i - (n - 1) * 0.5) * 3.58,
          pz = coast(px) - 18 - rand();
        if (kind === 'boards') onGround('parasol', j % 3, px, pz, dir);
        else if (i === 0 || i === n - 1) plant('palm', i % 3, px, pz, random(10, 14));
      }
    }
    const bx = centre - 18,
      bz = coast(bx) - 14;
    if (!inWay(bx, bz, 4)) onGround('boat', 0, bx, bz, dir + 0.16, 1, 1, 1, -0.19);
    for (let i = 0; i < 17; i++) {
      const x = centre + random(-46, 56),
        z = coast(x) - random(3.2, 15);
      if (inWay(x, z, 1.4) || !free(x, z, 1) || distance(x, z) > -1) continue;
      onGround(i % 3 === 0 ? 'carry' : 'walk', i % 5, x, z, (i % 2 ? 0 : Math.PI) + random(-1, 1));
      reserve(x, z, 1.9, 0.68);
    }
    if (j % 3 === 1) {
      const x = centre + 38,
        z = coast(x) - 20;
      if (free(x, z, 3) && !inWay(x, z, 2)) {
        onGround('tower', 0, x, z, beachTangent(x));
        reserve(x, z, 3, 2);
      }
    }
  }
  function addHome(x, z, w, d, rotation, upper) {
    const kind = upper ? 'flat' : 'home';
    const kx = clamp(w / 10, 0.59, 2.25),
      kz = clamp(d / 8, 0.66, 2.33);
    const idx = variant(6),
      ky = random(0.92, 1.23);
    reserve(x, z, kx * 5.45 + 1, kz * 4.38 + 1);
    onGround(kind, idx, x, z, rotation, kx, ky, kz);
    shade(x, z, Math.max(4, kx * 6));
    if (Math.abs(z - road(x)) < 34 && kz < 1.46) {
      for (let s of [-1, 1]) {
        const px = x + (kx * 5.42 + 1) * s * Math.cos(rotation),
          pz = z - (kx * 5.42 + 1) * s * Math.sin(rotation);
        if (!inWay(px, pz) && distance(px, pz) < -14) {
          plant('bush', variant(3), px, pz, random(1.13, 2.34));
          plant('bush', variant(3), px, pz + 1.42, random(1.42, 2.05));
        }
      }
    }
  }
  // Preserve OSM building locations first. Fill the uncharted street frontage
  // with an illustrative rhythm of arcades, low houses and terracotta roofs.
  for (const [x, z, w, d, deg, levels] of map.houses) {
    if (distance(x, z) > -15 || w < 3.1 || d < 3.1 || inWay(x, z, Math.min(5, d * 0.38)) || !free(x, z, 2))
      continue;
    addHome(x, z, w, d, -deg * DEG, (levels ?? 0) > 1 || rand() < 0.3);
  }
  for (const [row, chance] of [
    [-12, 0.82],
    [12, 0.64],
    [-33, 0.57],
    [-55, 0.41],
  ]) {
    for (let x = min; x < max; x += random(14, 22)) {
      if (rand() > chance) continue;
      const slope = (road(x + 8) - road(x - 8)) / 16;
      const z = road(x) + row * Math.hypot(1, slope) + random(-1.6, 1.6);
      if (!Number.isFinite(z) || distance(x, z) > -23 || inWay(x, z, 4.1) || !free(x, z, 5.6)) continue;
      addHome(
        x,
        z,
        random(8.67, 12.37),
        random(7.2, 8.48),
        -Math.atan(slope) + (row > 0 && rand() < 0.22 ? Math.PI : 0),
        rand() < 0.36
      );
    }
  }
  // Palms, gardens, small banana plants around the busy road.
  for (let x = min; x < max; x += random(3.55, 7.7)) {
    const edge = coast(x);
    const z = edge - random(18, 30);
    if (!inWay(x, z, 0.4) && free(x, z, 0.6) && distance(x, z) < -11 && Number.isFinite(z)) {
      const h = random(8.26, 16.3);
      plant(rand() > 0.08 ? 'palm' : 'tree', variant(4), x, z, h);
      shade(x, z, h * 0.39);
      for (let j = 0; j < 2; j++)
        plant('bush', variant(4), x + random(-1.2, 1.2), z + random(-1.5, 1.5), random(0.8, 2));
    }
  }
  for (let i = 0; i < 34900; i++) {
    const x = random(min, max),
      z = road(x) + random(-131, 64);
    if (!Number.isFinite(z) || inWay(x, z, 0.31) || !free(x, z, 1.13) || distance(x, z) > -21) continue;
    const palm = rand() < (z > road(x) - 34 ? 0.67 : 0.41);
    const h = palm ? random(9, 17.42) : random(5.43, 13.8);
    plant(palm ? 'palm' : 'tree', variant(4), x, z, h);
    shade(x, z, h * 0.4);
    reserve(x, z, 1.67, 1.67);
  }
  for (let i = 0; i < 13800; i++) {
    const x = random(min, max),
      z = road(x) - random(119, 486);
    if (!Number.isFinite(z) || inWay(x, z, 2) || !free(x, z, 1.5) || distance(x, z) > -14) continue;
    const h = random(8, 19.5);
    plant('tree', variant(4), x, z, h);
    shade(x, z, h * 0.46);
  }
  for (let i = 0; i < 16400; i++) {
    const x = random(min, max),
      z = road(x) - random(460, 1960);
    if (!Number.isFinite(z) || distance(x, z) > -18 || !free(x, z, 2)) continue;
    const h = random(12, 27);
    plant('tree', variant(4), x, z, h);
    shade(x, z, h * 0.46);
  }
  function rockLine(cx, offset, w, n, size) {
    for (let j = 0; j < n; j++) {
      const u = random(-1, 1),
        x = cx + u * w;
      const z = coast(x) + offset + random(-1, 1) * (1 - u * u) * Math.min(8, w * 0.61);
      if (!Number.isFinite(z) || inWay(x, z)) continue;
      const r = size * random(0.45, 1.41);
      install(
        'rock',
        variant(4),
        x,
        Math.max(-r * 0.31, height(x, z) - r * 0.21),
        z,
        random(0, Math.PI * 2),
        r * random(0.99, 1.44),
        r * (0.58 + 0.21 * (1 - u * u)),
        r * random(0.66, 1.21)
      );
    }
  }
  for (const [x, o, w, n, r] of [
    [-3184, 6, 17, 28, 2.6],
    [-3099, 0, 26, 32, 1.71],
    [-3045, 1, 24, 29, 1.9],
    [-2971, 1, 12, 15, 1.3],
    [-2853, 1, 9, 13, 1.64],
    [-2829, 3, 27, 42, 2.34],
    [-2816, 16, 6, 16, 2.73],
    [-2793, 10, 7, 9, 1.87],
    [-2719, 2, 43, 38, 1.66],
    [-2527, 4, 27, 47, 3],
    [-2428, 1, 47, 44, 2.13],
    [-2211, 5, 72, 92, 1.72],
    [-2020, 1, 29, 38, 2.4],
    [-1919, 6, 28, 42, 1.61],
    [-1749, 12, 31, 66, 2.31],
    [-1720, 46, 9, 18, 2.59],
    [-1691, 7, 17, 33, 2.17],
    [-1618, 2, 33, 38, 2.29],
    [-1514, 2, 23, 24, 1.48],
    [-1333, 2, 10, 13, 1.15],
    [-1169, 2, 17, 31, 2.08],
    [-1142, 14, 9, 23, 2.54],
    [-1079, 2, 26, 35, 1.97],
    [-1008, 4, 48, 71, 2.16],
    [-863, 1, 34, 41, 2.37],
    [-786, 4, 22, 23, 2.34],
    [-764, 15, 12, 19, 2],
  ])
    rockLine(x, o, w, n, r);
  for (let x = -704; x < max; x += random(36, 102)) {
    if ((x > 117 && x < 351) || (x > 1491 && x < 1770) || (x > 2874 && x < 3151)) continue;
    rockLine(x, random(-1, 7), random(13, 52), variant(45) + 18, random(1.16, 3.38));
  }
}

export function landscape(data, ctx, uniforms, low) {
  const root = new T.Group(),
    staticRoot = new T.Group();
  const solid = paintedMaterial(uniforms);
  const vehicles = transport(data, uniforms, solid);
  root.add(staticRoot, vehicles.infrastructure);
  const cells = new Map();
  const matrix = new T.Object3D();
  function place(kind, variant, x, y, z, angle, sx, sy, sz) {
    if (!Number.isFinite(x + y + z + angle)) return;
    const id = Math.floor(x / 240) + 1000 * Math.floor(z / 240);
    if (!cells.has(id)) cells.set(id, { x, z, items: [] });
    matrix.position.set(x, y, z);
    matrix.rotation.set(0, angle, 0);
    matrix.scale.set(sx, sy, sz);
    matrix.updateMatrix();
    cells.get(id).items.push({ kind, variant, x, z, matrix: matrix.matrix.clone() });
  }
  scatter(data, ctx, place);
  uniforms.landMap.value.needsUpdate = true;
  const pools = new Map();
  let lastYaw = -100,
    lastPitch = -100,
    fast = false;
  const frustum = new T.Frustum(),
    pv = new T.Matrix4(),
    sphere = new T.Sphere();
  const lasts = new T.Vector3(1e7, 0, 1e7);
  const limits = {
    bush: 184,
    carry: 273,
    walk: 273,
    boat: 472,
    tower: 580,
    parasol: 664,
    villa: 558,
    boards: 486,
    palm: 1600,
    tree: 2130,
    home: 2080,
    flat: 2080,
    rock: 1720,
  };
  function update(camera, v, t, moving = false) {
    if (!root.visible) return;
    vehicles.update(v, t);
    const eye = camera.position;
    if (
      fast === moving &&
      lasts.distanceTo(eye) < Math.min(180, 23 + 0.084 * v.range) &&
      Math.abs(v.yaw - lastYaw) < 0.11 &&
      Math.abs(v.pitch - lastPitch) < 0.09
    )
      return;
    lastYaw = v.yaw;
    lastPitch = v.pitch;
    fast = moving;
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pv);
    sphere.radius = 43 + 0.18 * v.range;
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
        const metric = radius * 0.76 + v.range * 0.32;
        if (metric > limits[kind]) continue;
        if (low && radius > 777 + v.range * 1.35) continue;
        let detail = 0;
        if (kind === 'home' || kind === 'flat') {
          detail = metric < 147 ? 1 : 0;
        } else if (kind === 'tree' || kind === 'palm') {
          if (metric > 875 && Math.abs((x * 7) % 1) > 0.81) continue;
          detail = metric < 99 ? 2 : metric < 235 ? 1 : 0;
        }
        if (
          (moving || metric > 481) &&
          (kind === 'tree' || kind === 'palm' || kind === 'home' || kind === 'flat')
        )
          detail = -1;
        if (moving && detail !== -1 && kind !== 'rock') continue;
        const geom = prefab(kind, variant, detail);
        if (!batches.has(geom)) batches.set(geom, []);
        batches.get(geom).push(item.matrix);
      }
    }
    for (const batch of pools.values()) batch.visible = false;
    for (const [geom, instances] of batches) {
      let batch = pools.get(geom);
      if (!batch || batch.instanceMatrix.count < instances.length) {
        if (batch) {
          staticRoot.remove(batch);
          batch.dispose();
        }
        const cap = Math.max(16, 2 ** Math.ceil(Math.log2(instances.length * 1.06)));
        batch = new T.InstancedMesh(geom, solid, cap);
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
  return { root, staticRoot, traffic: vehicles.traffic, update };
}
