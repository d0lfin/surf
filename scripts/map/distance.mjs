// Rebuild after replacing local.json. No other step of the website or the
// daily forecast workflow needs to rasterize the coastline.
import { readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const file = name => new URL('../../data/map/' + name, import.meta.url);
const map = JSON.parse(await readFile(file('local.json'), 'utf8'));
const W = 3584,
  H = 2048;
const mask = new Uint8Array(W * H);
const result = new Uint8Array(W * H);
const asX = x => (x + 6144) / 4 - 0.5;
const asY = y => (y + 4608) / 4 - 0.5;
function fill(ring, land) {
  const edges = new Map();
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const a = asY(ring[i + 1]),
      b = asY(ring[j + 1]);
    const start = Math.max(0, Math.ceil(Math.min(a, b))),
      end = Math.min(H, Math.ceil(Math.max(a, b)));
    for (let y = start; y < end; y++) {
      const left = asX(ring[i]),
        right = asX(ring[j]);
      if (!edges.has(y)) edges.set(y, []);
      edges.get(y).push(left + ((right - left) * (y - a)) / (b - a));
    }
  }
  for (const [y, xs] of edges) {
    xs.sort((a, b) => a - b);
    for (let j = 1; j < xs.length; j += 2) {
      mask.fill(land, y * W + Math.max(0, Math.ceil(xs[j - 1])), y * W + Math.min(W, Math.ceil(xs[j])));
    }
  }
}
map.land.forEach(r => fill(r, 1));
map.water.forEach(r => fill(r, 0));
map.lakeIslands.forEach(r => fill(r, 1));
// Two directional chamfer sweeps. One encoded unit is two metres, negative
// on land. The high resolution edge.bin field takes over near the strand.
const dist = new Uint16Array(W * H).fill(1536);
for (const s of [1, -1]) {
  const stride = s * W;
  for (let row = 0; row < H; row++) {
    const y = s === 1 ? row : H - 1 - row;
    for (let col = 0; col < W; col++) {
      const x = s === 1 ? col : W - 1 - col,
        i = y * W + x;
      let d = dist[i];
      if (col) d = Math.min(d, mask[i] === mask[i - s] ? dist[i - s] + 16 : 8);
      if (row) {
        d = Math.min(d, mask[i] === mask[i - stride] ? dist[i - stride] + 16 : 8);
        if (col) d = Math.min(d, dist[i - stride - s] + 23);
        if (col < W - 1) d = Math.min(d, dist[i - stride + s] + 23);
      }
      dist[i] = d;
      if (s === -1) result[i] = Math.max(0, Math.min(255, Math.round(64 + (mask[i] ? -d : d) / 8)));
    }
  }
}
const compressed = gzipSync(result, { level: 9 });
await writeFile(file('shore.bin'), compressed);
console.log('Shore mask', W, '×', H, compressed.byteLength, 'bytes');
