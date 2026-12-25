import { paint, path } from './common.js';
import { clamp, mix, smooth } from '../geo.js';

// Materials shared by the roof mesh, its map-scale footprint and Canvas 2D.
export const roofs = [
  '#b86846',
  '#8e4933',
  '#ab8968',
  '#777c80',
  '#588897',
  '#d2cfc0',
  '#857c6d',
  '#614e43',
  '#c4c6c1',
  '#66775a',
  '#8b867c',
  '#a76549',
];
export const terraceRoof = kind => kind === 5 || kind === 6 || kind === 10 || kind === 11;

export function groundPaint({ map, cover, canopy }, flat = false) {
  // The regional colour layer uses the median of clear Sentinel-2 pixels.
  // Keep the 8 m sampling independent from the finer vector drawings.
  const source = paint(1792, 1024);
  const image = source.createImageData(1792, 1024);
  for (let i = 0; i < cover.length; i += 4) {
    const green = clamp((cover[i] - 8) / 232);
    const albedo = cover[i + 1] / 252;
    // The perspective renderer applies the local canopy shading in GLSL.
    // Bake it into the base colour only for the Canvas map.
    const shade = flat ? smooth(0.16, 0.88, (0.79 * cover[i]) / 255 + 0.21 * (1 - cover[i + 1] / 255)) : 0;
    const gain = (0.73 + 0.51 * albedo) * (1 - 0.31 * shade);
    const coverMix = green * green;
    const fallow = green - coverMix;
    image.data[i] = gain * (178 - 117 * coverMix - 67 * fallow);
    image.data[i + 1] = gain * (157 - 44 * coverMix + 29 * fallow);
    image.data[i + 2] = gain * (125 - 62 * coverMix - 109 * fallow + 14 * shade);
    image.data[i + 3] = 255;
  }
  source.putImageData(image, 0, 0);
  const ctx = paint(3584, 2048);
  ctx.drawImage(source.canvas, 0, 0, 3584, 2048);
  ctx.setTransform(0.25, 0, 0, 0.25, 1536, 1152);
  ctx.lineJoin = ctx.lineCap = 'round';
  for (const p of map.field) {
    ctx.fillStyle = '#b7c97552';
    path(ctx, p);
    ctx.fill();
  }
  for (const p of map.paths) {
    path(ctx, p, 1);
    ctx.strokeStyle = '#c9b68a';
    ctx.lineWidth = p[0];
    ctx.stroke();
  }
  for (const p of map.rail) {
    path(ctx, p, 1);
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#645340';
    ctx.stroke();
  }
  for (const p of map.road) {
    path(ctx, p, 1);
    ctx.strokeStyle = '#ae9f7d';
    ctx.lineWidth = [0, 5, 7, 12][p[0]];
    ctx.stroke();
    ctx.strokeStyle = ['', '#c7b792', '#a89d86', '#686867'][p[0]];
    ctx.lineWidth = [0, 3, 5, 9.5][p[0]];
    ctx.stroke();
  }
  // Diffuse occlusion stays below the measured canopy. Distant crowns
  // fade into their own texture, without a second row of invented trees.
  ctx.fillStyle = 'rgba(23,54,33,.52)';
  for (let i = 0; i < canopy.length; i += 3) {
    const x = canopy[i] / 2,
      z = canopy[i + 1] / 2;
    const r = mix(2, 6, clamp((canopy[i + 2] & 127) / 62));
    ctx.beginPath();
    ctx.ellipse(x + r * 0.13, z - r * 0.24, r * 1.15, r, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const p of map.pools) {
    path(ctx, p);
    ctx.strokeStyle = '#e0cfac';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.fillStyle = '#40a9be';
    ctx.fill();
  }
  ctx.scale(0.5, 0.5);
  for (const b of map.buildings) {
    if (b[2] & 128) continue;
    path(ctx, b, 3);
    ctx.closePath();
    ctx.strokeStyle = '#504c39ba';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fillStyle = roofs[b[1]];
    ctx.fill();
  }
  return ctx.canvas;
}

// Ocean colours for Canvas 2D follow the same persistent optical signal
// as in the shaders. The original bathymetric grid is used for contours.
function shelfPaint({ shore, cover, surface }) {
  const ctx = paint(1792, 1024);
  const image = ctx.createImageData(1792, 1024);
  const palette = [
    [123, 192, 163],
    [41, 129, 116],
    [25, 86, 93],
    [18, 59, 75],
  ];
  const sand = [153, 164, 103];
  const lagoon = [46, 73, 62],
    outlet = [159, 154, 94];
  const table = new Uint8ClampedArray(385 * 3);
  for (let i = 0; i <= 384; i++) {
    for (let k = 0; k < 3; k++) {
      const base = mix(palette[0][k], palette[1][k], smooth(0, 49, i));
      const mid = mix(base, palette[2][k], smooth(38, 172, i));
      table[i * 3 + k] = mix(mid, palette[3][k], smooth(135, 373, i));
    }
  }
  for (let j = 0; j < 1024; j++)
    for (let i = 0; i < 1792; i++) {
      const dst = (j * 1792 + i) * 4;
      const d = Math.max(0, shore[(j * 2 + 1) * 3584 + i * 2 + 1] * 2 - 128);
      const light = cover[dst + 2] / 252;
      const optical = 8 + 174 * (1 - light) ** 1.5;
      const v = Math.round(mix(d, optical, 0.66 * smooth(0, 19, d) * (1 - smooth(100, 376, d)))) * 3;
      const shoal = d > 3 && d < 192 ? 0.42 * Math.max(0, surface(i * 8 - 6140, j * 8 - 4604)) : 0;
      const sheltered = smooth(0.04, 0.84, cover[dst + 3] / 252);
      const amber = sheltered ? smooth(0.09, 0.92, Math.sqrt(light)) : 0;
      const breaking = d > 9 ? 0.16 * smooth(0.02, 0.84, cover[dst + 1] / 252) : 0;
      for (let k = 0; k < 3; k++) {
        const ocean = mix(mix(table[v + k], sand[k], shoal), 240, breaking);
        image.data[dst + k] = mix(ocean, mix(lagoon[k], outlet[k], amber), sheltered);
      }
      image.data[dst + 3] = 255;
    }
  ctx.putImageData(image, 0, 0);
  return ctx.canvas;
}

// Project the same map in browsers without WebGL. Use paths for close-ups
// and the rasterized canopy/roof silhouettes at regional scales.
export function planLayers(data) {
  const { map, canopy } = data;
  const base = groundPaint(data, true);
  const shelf = shelfPaint(data);
  function shape(list, start = 0) {
    const path = new Path2D();
    for (const ring of list) {
      path.moveTo(ring[start], ring[start + 1]);
      for (let j = start + 2; j < ring.length; j += 2) path.lineTo(ring[j], ring[j + 1]);
      if (!start) path.closePath();
    }
    return path;
  }
  // Water that flows out of the land must be subtracted only on dry land.
  const land = shape(map.land);
  const sea = new Path2D(land);
  sea.rect(-6144, -4608, 14336, 8192);
  const water = shape([...map.water, ...map.lakeIslands]);
  const rock = shape([...map.rocks, ...map.rockHoles]);
  const exposed = shape(map.exposed || []);
  const sand = shape(map.beach);
  const groves = shape(map.groves);
  const pools = shape(map.pools);
  const tree = ['#30593c', '#48713d', '#56713b', '#33684b'];
  const roads = [1, 2, 3].map(i =>
    shape(
      map.road.filter(r => r[0] === i),
      1
    )
  );
  const rail = shape(map.rail, 1);
  function fill(ctx, p, col) {
    ctx.fillStyle = col;
    ctx.fill(p, 'evenodd');
  }
  function line(ctx, p, col, width) {
    ctx.strokeStyle = col;
    ctx.lineWidth = width;
    ctx.stroke(p);
  }
  function draw(ctx, v, radius) {
    ctx.save();
    ctx.clip(land, 'evenodd');
    ctx.drawImage(base, -6144, -4608, 14336, 8192);
    fill(ctx, groves, '#3657239e');
    ctx.save();
    ctx.clip(water, 'evenodd');
    ocean(ctx);
    ctx.restore();
    fill(ctx, sand, '#e8ca98');
    fill(ctx, rock, '#675b50');
    ctx.restore();
    ctx.save();
    ctx.clip(sea, 'evenodd');
    fill(ctx, rock, '#1d3b35a9');
    fill(ctx, exposed, '#685c51');
    ctx.restore();
    line(ctx, roads[0], '#c4b799', 3.2);
    line(ctx, roads[1], '#ac9d80', 5.2);
    line(ctx, roads[2], '#666469', 9.4);
    line(ctx, rail, '#575040', 3.3);
    if (v.range > 3900) return;
    if (v.range < 1300) {
      for (let i = 0; i < canopy.length; i += 3) {
        const x = canopy[i] / 2,
          z = canopy[i + 1] / 2;
        if (Math.abs(x - v.x) > radius || Math.abs(z - v.z) > radius) continue;
        const r = 1.38 + Math.min(4.5, (canopy[i + 2] & 127) * 0.078);
        ctx.fillStyle = tree[i % 4];
        ctx.beginPath();
        ctx.arc(x, z, r, 0, 2 * Math.PI);
        ctx.fill();
        if (canopy[i + 2] & 128 && v.range < 450) {
          ctx.strokeStyle = '#84a747';
          ctx.lineWidth = r * 0.22;
          ctx.beginPath();
          for (let k = 0; k < 8; k++) {
            ctx.moveTo(x, z);
            ctx.lineTo(x + Math.cos(i + k * 0.785) * r, z + Math.sin(i + k * 0.785) * r);
          }
          ctx.stroke();
        }
      }
    }
    ctx.save();
    ctx.scale(0.5, 0.5);
    for (const b of map.buildings) {
      if (b[2] & 128) continue;
      if (Math.abs(b[3] / 2 - v.x) > radius + 80 || Math.abs(b[4] / 2 - v.z) > radius + 80) continue;
      path(ctx, b, 3);
      ctx.closePath();
      ctx.fillStyle = roofs[b[1]];
      ctx.strokeStyle = '#49362299';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fill();
    }
    ctx.restore();
    line(ctx, pools, '#f5e1b5', 1.8);
    fill(ctx, pools, '#50bccd');
  }
  function ocean(ctx) {
    ctx.drawImage(shelf, -6144, -4608, 14336, 8192);
  }
  return { sea, ocean, draw };
}
