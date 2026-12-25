import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { project } from '../src/geo.js';
import { groundData } from '../src/scene/ground.js';
import { roofs } from '../src/scene/plan.js';
import { prefab } from '../src/scene/prefabs.js';
import { extent, referenceAt, acquisition } from '../src/ui/imagery.js';
import { frames } from '../compare/frames.js';

const file = path => readFileSync(new URL('../data/' + path, import.meta.url));
const json = path => JSON.parse(file(path + '.json'));
const grid = name => file('map/' + name + '.bin');
const unpack = name => gunzipSync(grid(name));
const map = json('map/local'),
  photos = json('map/photos');
const canopy = unpack('canopy'),
  cover = unpack('cover'),
  edge = unpack('edge');
const terrain = groundData(map, grid('hills'), grid('depth'), unpack('shore'), { edge, cover });
const spots = json('spots').map(s => ({ ...s, ...project(s.lon, s.lat) }));
const { coast, distance, height, surface, road, track, median } = terrain;
function pixel(x, z) {
  const i = 4 * (Math.floor((z + 4608) / 8) * 1792 + Math.floor((x + 6144) / 8));
  return cover.subarray(i, i + 4);
}

test('overlapping strips of the 1.5 m shore grid meet without a seam', () => {
  const stride = 3584 * 4;
  assert.equal(edge.length, stride * 1280);
  assert.equal(cover.length, 1792 * 1024 * 4);
  for (let row = 0; row < 640; row++) {
    const a = (row + 1) * stride;
    const b = (row + 640) * stride;
    assert.ok(edge.subarray(a - 8, a).equals(edge.subarray(b, b + 8)));
  }
  for (const z of [-470, -128, 0, 100, 136, 250, 475]) {
    for (const sample of [distance, surface, height]) {
      assert.ok(Math.abs(sample(766.499, z) - sample(766.501, z)) < 0.01);
    }
  }
  for (const spot of spots) {
    assert.ok(distance(spot.x, spot.z) > 15, spot.id);
    assert.ok(Math.abs(distance(spot.x, coast(spot.x))) < 5, spot.id);
    assert.ok(Number.isFinite(road(spot.x) + track(spot.x)), spot.id);
  }
});

test('both lagoon bridges cross water, with emerged islands and sheltered water upstream', () => {
  const x = -3073;
  assert.ok(distance(x, road(x)) > 8);
  assert.ok(distance(x, track(x)) > 0);
  assert.ok(median(x) > 3 && median(-2750) < 1);
  assert.ok(pixel(x, 40)[3] > 220);
  assert.ok(pixel(-2901, 249)[3] < 12);
  assert.ok(distance(-3111, -1050) < -20 && distance(-3183, -365) < -15);
  assert.ok(map.lakeIslands.length >= 13);
  assert.ok(map.walls.length >= 9);
});

test('the outlet brightens between the jetties and recurrent breakers stay offshore', () => {
  const channel = pixel(-3081, -132),
    outlet = pixel(-3185, 193);
  for (const cell of [channel, outlet]) {
    assert.ok(cell[3] > 220);
    assert.equal(cell[1], 0);
  }
  assert.ok(outlet[2] > channel[2] + 140);
  for (const id of ['rock', 'kabalana', 'lazy-left']) {
    const { x, z } = spots.find(s => s.id === id);
    assert.ok(pixel(x, z)[1] > 160, id);
    assert.ok(pixel(x, z + 380)[1] < 15, id);
  }
});

test('the sand, revetments, submerged bar and exposed island are distinct', () => {
  assert.ok(surface(-2901, 162) < -0.8);
  assert.ok(surface(-2800, 151) > 0.8 && height(-2800, 151) < 0.9);
  assert.ok(surface(-1992, 134) > 0.75 && surface(-1992, 126) < -0.8);
  assert.ok(surface(-1142, 68) > 0.8 && surface(-1142, 36) < 0.2);
  assert.ok(height(1116, 244) > 4);
  assert.ok(distance(2240, 221) > 60 && surface(2240, 221) > 0.55);
  assert.ok(coast(2295) < 150 && distance(2295, 341) < -8);
  assert.ok(height(2295, 341) > 4 && pixel(2295, 341)[0] > 140);
  assert.ok(surface(2276, 325) > 0.75);
  assert.ok(surface(2285, 383) < -0.75 && height(2285, 383) > 1);
});

test('real footprints retain their polygons, source flags and a dry foundation', () => {
  const sources = [0, 0, 0],
    elevations = [0, 0, 0];
  let complex = 0,
    measuredColour = 0;
  for (const [h, style, flags, ...ring] of map.buildings) {
    assert.ok(Number.isInteger(h) && h > 0 && h <= 480);
    assert.ok(roofs[style]);
    assert.ok((flags & 3) < 3 && (flags & 12) < 12);
    sources[flags & 3]++;
    elevations[(flags & 12) >> 2]++;
    if (flags & 16) measuredColour++;
    assert.ok(ring.length >= 6 && ring.length % 2 === 0);
    if (ring.length > 8) complex++;
    let area = 0;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      assert.ok(ring[j] !== ring[i] || ring[j + 1] !== ring[i + 1]);
      area += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
      // The coarser inland grid can round a bank by part of one cell.
      assert.ok(distance(ring[i] / 2, ring[i + 1] / 2) < 2);
    }
    assert.ok(Math.abs(area) > 8);
  }
  assert.ok(sources[0] > 5900 && sources[1] > 3000 && sources[2] > 0);
  assert.ok(elevations[1] > 5000 && elevations[2] >= 15);
  assert.ok(complex > 800 && measuredColour > 300);
});

test('surveyed roof colours and canopy occlusion resolve to unique, matching footprints', () => {
  const { reviewedRoofs, occluded } = json('../scripts/map/traces');
  const footprints = map.buildings.map(([height, style, flags, ...ring]) => {
    let area = 0,
      cx = 0,
      cz = 0;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const cross = ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
      area += cross;
      cx += (ring[j] + ring[i]) * cross;
      cz += (ring[j + 1] + ring[i + 1]) * cross;
    }
    // The survey stores rounded polygon centroids in metres. The ring
    // has half-metre coordinates and the cross sum is twice its area.
    return { x: cx / (6 * area), z: cz / (6 * area), height, style, flags };
  });
  const visible = footprints.filter(b => b.flags & 32);
  const hidden = footprints.filter(b => b.flags & 128);
  const used = new Set();
  function match(candidates, x, z, tolerance) {
    const hits = candidates.filter(b => (b.x - x) ** 2 + (b.z - z) ** 2 < tolerance ** 2);
    assert.equal(hits.length, 1, `footprint near ${x}, ${z}`);
    assert.ok(!used.has(hits[0]));
    used.add(hits[0]);
    return hits[0];
  }
  assert.ok(visible.length >= 500 && reviewedRoofs.length >= 450);
  for (const [x, z, style] of reviewedRoofs) {
    const b = match(visible, x, z, 1);
    assert.equal(b.style, style);
    assert.equal(b.flags & 240, 32);
  }
  assert.equal(hidden.length, occluded.length);
  assert.equal(new Set(occluded.map(([id]) => id)).size, occluded.length);
  for (const [, x, z] of occluded) {
    const b = match(hidden, x, z, 2);
    assert.equal(b.flags & 3, 0);
    assert.equal(b.flags & 120, 0);
    assert.ok(pixel(b.x, b.z)[0] > 190);
  }
});

test('sand tongues at Chickens and Midigama stay below water between distinct rock ledges', () => {
  for (const [x, z] of [
    [3414, -170],
    [3413, -165],
    [1345, 216],
    [1350, 222],
  ]) {
    assert.ok(distance(x, z) > 6);
    assert.ok(surface(x, z) > 0.65 && height(x, z) < 0);
  }
  for (const [x, z] of [
    [3394, -154],
    [3433, -168],
    [1255, 319],
  ]) {
    assert.ok(distance(x, z) > 12 && surface(x, z) < -0.7);
  }
  assert.ok(map.exposed.length >= 20);
  assert.ok(map.shoals.length >= 3);
  // The brown bar near Plantations is not a permanent rocky outcrop.
  assert.ok(Math.abs(surface(4499, -236)) < 0.2);
});

test('mapped utility structures replace their duplicate houses and the clock clears A2 traffic', () => {
  const replaced = new Set();
  for (const tower of map.towers) {
    const { x, z, kind, building, roof, osm } = tower;
    assert.match(osm, /^(node|way)\/\d+$/);
    assert.ok(distance(x, z) < -3 && tower.height > 0);
    const geo = prefab(kind, roof);
    geo.computeBoundingBox();
    assert.ok(Number.isFinite(geo.boundingSphere.radius));
    assert.ok(geo.boundingBox.max.y >= 8);
    if (building != null) {
      assert.equal(map.buildings[building][0], Math.round(tower.height * 10));
      assert.equal(replaced.has(building), false);
      replaced.add(building);
    }
    if (kind === 'clock') {
      const positions = geo.getAttribute('position');
      const c = Math.cos(0.41),
        s = Math.sin(0.41);
      for (let i = 0; i < positions.count; i++) {
        const a = x + c * positions.getX(i) - s * positions.getZ(i);
        const b = z + s * positions.getX(i) + c * positions.getZ(i);
        const slope = (road(a + 2) - road(a - 2)) / 4;
        assert.ok((road(a) - b) / Math.hypot(slope, 1) > 4.4);
      }
    }
  }
  assert.deepEqual(map.towers.map(t => t.kind).sort(), ['clock', 'mast', 'mast', 'tank', 'tank']);
  assert.equal(replaced.size, 3);
});

test('canopy samples are unique, on land and retain the distinction between maxima and infill', () => {
  assert.equal(canopy.length % 6, 0);
  const positions = new Set();
  let measured = 0,
    inferred = 0,
    palms = 0;
  for (let i = 0; i < canopy.length; i += 6) {
    const x = canopy.readInt16LE(i) / 2,
      z = canopy.readInt16LE(i + 2) / 2,
      flags = canopy.readInt16LE(i + 4);
    positions.add(x * 100000 + z);
    assert.ok(distance(x, z) <= 0);
    assert.ok((flags & 127) > 0 && (flags & 127) <= 116);
    if (flags & 256) inferred++;
    else measured++;
    if (flags & 128) palms++;
  }
  assert.equal(positions.size, canopy.length / 6);
  assert.ok(measured > 12000 && inferred > measured && palms > 0 && palms < positions.size);
});

test('before and after frames have matching dimensions and link to valid coast views', () => {
  assert.equal(new Set(frames.map(f => f.key)).size, frames.length);
  for (const { key, spot, mode } of frames) {
    assert.ok(spots.some(s => s.id === spot));
    assert.ok(['', 'road', 'beach', 'coast'].includes(mode));
    const pair = ['old', 'new'].map(version => file('../compare/' + key + '-' + version + '.webp'));
    for (const frame of pair) {
      assert.equal(frame.toString('ascii', 8, 16), 'WEBPVP8X');
      assert.equal(frame.readUInt32LE(4) + 8, frame.length);
      assert.equal(frame.readUIntLE(24, 3) + 1, 1280);
      assert.equal(frame.readUIntLE(27, 3) + 1, 730);
    }
    assert.ok(!pair[0].equals(pair[1]));
  }
});

test('every acquisition has an image matching the recorded extent and local cloud statistics', () => {
  const { bounds, scenes } = photos;
  assert.ok(scenes.length >= 6);
  assert.equal(new Set(scenes.map(s => s.id)).size, scenes.length);
  const keys = scenes.map(s => s.id.split('_')[2]);
  assert.deepEqual(keys, [...keys].sort());
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(scenes.find(s => s.id === photos.default).usable > 90);
  for (const [i, s] of scenes.entries()) {
    assert.match(s.id, /^S2[ABC]_44NMM_\d{8}_\d_L2A$/);
    assert.ok(acquisition(s).includes(keys[i].slice(0, 4)));
    assert.ok(s.usable >= 0 && s.usable <= 100);
    for (const { id } of spots) assert.ok(s.spots[id] >= 0 && s.spots[id] <= 100);
    const image = file('map/' + keys[i] + '.webp');
    assert.equal(image.toString('ascii', 8, 16), 'WEBPVP8 ');
    assert.equal(image.readUInt32LE(4) + 8, image.length);
    assert.equal((image.readUInt16LE(26) & 16383) * 10, bounds[2]);
    assert.equal((image.readUInt16LE(28) & 16383) * 10, bounds[3]);
  }
});

test('portrait and landscape comparisons use one metric frame and a matching Esri centre', () => {
  const [west, north, w, h] = photos.bounds;
  for (const spot of spots)
    for (const ratio of [0.56, 1, 1.8, 2.4, 4.2, 6])
      for (const zoom of [1, 2]) {
        const f = extent(spot, coast, photos.bounds, ratio, zoom);
        assert.ok(Math.abs(f.width / f.height - ratio) < 1e-8);
        assert.ok(west <= f.x - f.width / 2 && f.x + f.width / 2 <= west + w);
        assert.ok(north <= f.z - f.height / 2 && f.z + f.height / 2 <= north + h);
        const ref = new URL(referenceAt(f));
        assert.equal(ref.hostname, 'livingatlas.arcgis.com');
        const params = new URLSearchParams(ref.hash.slice(1));
        const pt = project(...params.get('mapCenter').split(',').map(Number));
        assert.ok(Math.hypot(pt.x - f.x, pt.z - f.z) < 0.1);
      }
});
test('the dates and resolution in the viewer agree with the recorded satellite survey', () => {
  const report = json('../docs/imagery');
  const hits = report.wayback.features;
  const ids = new Set(hits.flatMap(hit => hit.spots));
  assert.deepEqual(ids, new Set(spots.map(s => s.id)));
  for (const entry of hits) {
    assert.equal(entry.SRC_DATE, 20240210);
    assert.equal(entry.SRC_RES, 0.5);
    assert.equal(entry.SRC_DESC, 'WV02');
  }
  const link = new URL(referenceAt(spots[0]));
  const params = new URLSearchParams(link.hash.slice(1));
  assert.equal(params.get('active'), report.wayback.active);

  const search = report.sentinel.scenes;
  assert.ok(search.length >= 50);
  for (const s of search) {
    const saved = photos.scenes.find(photo => photo.id === s.id);
    if (saved) assert.equal(s.usable, saved.usable);
  }
  assert.equal(search[0].id, photos.scenes.at(-1).id);
  assert.equal(search.find(s => s.usable >= 90).id, photos.default);
});
