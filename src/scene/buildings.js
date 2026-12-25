import * as T from '../../vendor/three/three.module.min.js';
import { clamp } from '../geo.js';
import { common, coverGL } from './common.js';
import { sunGL } from './light.js';
import { roofs, terraceRoof } from './plan.js';

const walls = [
  '#e7d4b8',
  '#e4decb',
  '#c4b393',
  '#ddd6cc',
  '#f0d7b1',
  '#adcac1',
  '#dbc699',
  '#efebe0',
  '#d5c9b4',
  '#eee8d9',
  '#cbc7bf',
  '#f7eedc',
  '#d2ded7',
  '#c6d1d6',
  '#d39e75',
  '#cfbcaa',
];
const awnings = [0x467c79, 0x984536, 0x415766, 0x52785e, 0xbd8743, 0x9a6b55];
const colour = hex => parseInt(hex.slice(1), 16);
const roofPaint = roofs.map(colour),
  plaster = walls.map(colour);
const vertexShader = /* glsl */ `
  attribute vec3 surface;
  varying vec3 pigment, worldPos, face;
  void main() {
    pigment=color;
    face=surface;
    worldPos=position;
    gl_Position=projectionMatrix*viewMatrix*vec4(worldPos,1.);
  }`;

const fragmentShader =
  common +
  coverGL +
  sunGL +
  /* glsl */ `
  varying vec3 pigment, worldPos, face;
  void main(){
    vec3 n=normalize(cross(dFdx(worldPos),dFdy(worldPos)));
    vec3 paint=pigment;
    float glow=0.;
    float dist=length(worldPos-cameraPosition);
    float close=1.-smoothstep(122.,414.,dist);
    float grain=texture2D(noiseMap,worldPos.xz*.06+worldPos.y*.014).a;
    if(face.z>.5 && face.z<1.5){
      // A storey and a window bay span one unit each. Short return walls
      // have no openings. Sills, eaves and frames taper out with distance.
      vec2 uv=fract(face.xy);
      vec2 aa=clamp(fwidth(face.xy)*.65,.004,.25);
      float balcony=step(1.15,face.z);
      float arcade=step(1.25,face.z)*(1.-step(1.,face.y));
      float open=max(arcade,balcony*.69);
      vec2 size=mix(vec2(.205+.55*min(.1,face.z-1.),.244),vec2(.422,.383),open);
      vec2 f=abs(uv-vec2(.5,.53-.124*open));
      vec2 trim=1.-smoothstep(size-aa,size+aa,f);
      vec2 aperture=1.-smoothstep(size+vec2(.029)-aa,size+vec2(.029)+aa,f);
      float windowArea=trim.x*trim.y*step(.0,face.y);
      float outer=aperture.x*aperture.y*step(.0,face.y);
      float frame=1.-smoothstep(.006,.019+aa.x,f.x);
      frame=max(frame,1.-smoothstep(.009,.021+aa.y,abs(uv.y-.674)));
      float block=fract(sin(dot(floor(worldPos.xz/4.0)+floor(face.y),vec2(4.21,17.711)))*948.17);
      vec3 glass=mix(vec3(.085,.146,.172),vec3(.31,.43,.464),uv.y);
      float curtains=smoothstep(.72,.86,block)*smoothstep(.08,.19,f.x+.041*sin(49.*uv.x));
      glass=mix(glass,vec3(.562,.515,.406),curtains*.73);
      glass+=vec3(.054,.063,.078)*(grain+block-.69);
      float slats=smoothstep(.02,.07,abs(fract(uv.y*13.)-.5));
      float shutter=(1.-step(.25,block))*arcade;
      glass=mix(glass,vec3(.32,.357,.33)*(.73+.34*slats),shutter);
      float fade=1.-smoothstep(350.,1050.,dist);
      paint*=.86+.13*smoothstep(-.05,.48,face.y);
      paint*=1.-.117*smoothstep(.86,1.,uv.y);
      paint*=1.-.21*(1.-smoothstep(.025,.155,face.y));
      paint*=1.-.13*balcony;
      paint=mix(paint,paint*.72,(1.-smoothstep(.0,.036+aa.y,abs(f.y-size.y-.038)))*step(f.x,size.x+.063)*close);
      paint=mix(paint,vec3(.375,.287,.23),outer*fade);
      paint=mix(paint,glass,windowArea*(1.-.62*frame*close)*fade);
      glow=windowArea*(1.-frame*close)*smoothstep(.51,.68,block)*fade*(1.-.69*curtains);
    }else if(face.z>1.5 && face.z<2.5){
      // Small variations across rows distinguish clay and corrugated roofs.
      float lines=dot(worldPos.xz,normalize(n.zx*vec2(-1.,1.)+vec2(.0001)))*4.87;
      float seams=pow(max(0.,cos(lines*TAU)),4.);
      float tiles=1.-smoothstep(.06,.18,abs(fract(worldPos.y*7.4)-.5));
      paint*=1.+close*(seams*.161-.07*tiles-.014);
    }else if(face.z>2.5){
      paint+=vec3(.13,.21,.23)*grain;
    }
    vec2 observed=texture2D(coverMap,groundUV(worldPos.xz)).rg;
    float distant=smoothstep(155.,920.,dist);
    float canopy=canopyShade(observed);
    paint*=.972+(grain-.5)*.093-distant*(.064+.316*canopy);
    vec3 c=lit(worldPos,n,paint);
    c=mix(c,vec3(1.,.693,.295),glow*(1.-day));
    gl_FragColor=vec4(atm(c,worldPos),1.);
  }`;

// Helpers live in an east/south metric plane. Local Y of a Vector2 is Z
// of the world. The winding lets us offset fascia and balconies outwards.
function polygon(row, start, scale) {
  const ring = [];
  for (let i = start; i < row.length; i += 2) ring.push(new T.Vector2(row[i] * scale, row[i + 1] * scale));
  if (ring[0].equals(ring.at(-1))) ring.pop();
  if (!T.ShapeUtils.isClockWise(ring)) ring.reverse();
  return ring;
}
const point = (p, y) => [p.x, y, p.y];
const halfway = (a, b) => a.clone().lerp(b, 0.5);

function meshBuilder(data, detail) {
  const positions = [],
    colors = [],
    face = [],
    indices = [];
  function vertex(v, c, mode = 0, u = 0, h = 0) {
    positions.push(...v);
    colors.push(c >> 16, (c >> 8) & 255, c & 255);
    face.push(u, h, mode);
  }
  function triangle(a, b, c, color, mode = 0) {
    const n = positions.length / 3;
    vertex(a, color, mode);
    vertex(b, color, mode);
    vertex(c, color, mode);
    indices.push(n, n + 1, n + 2);
  }
  function quad(a, b, c, d, color, mode = 0, count = 0, min = 0, max = 0) {
    const n = positions.length / 3;
    vertex(a, color, mode, 0, min);
    vertex(b, color, mode, count, min);
    vertex(c, color, mode, count, max);
    vertex(d, color, mode, 0, max);
    indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  function flat(ring, y, color, mode = 0) {
    for (const [a, b, c] of T.ShapeUtils.triangulateShape(ring, []))
      triangle(point(ring[a], y), point(ring[b], y), point(ring[c], y), color, mode);
  }
  function hip(ring, eave, rise, color) {
    // Hip ridge follows the measured long walls, including skewed lots.
    const corners = ring.slice();
    if (corners[0].distanceTo(corners[1]) < corners[1].distanceTo(corners[2]))
      corners.push(corners.shift());
    const [a, b, c, d] = corners;
    const start = halfway(a, d),
      end = halfway(b, c);
    const k = Math.min(0.47, (0.415 * a.distanceTo(d)) / start.distanceTo(end));
    const l = point(start.clone().lerp(end, k), eave + rise);
    const r = point(end.clone().lerp(start, k), eave + rise);
    const [A, B, C, D] = corners.map(p => point(p, eave));
    quad(A, B, r, l, color, 2);
    quad(C, D, l, r, color, 2);
    triangle(A, D, l, color, 2);
    triangle(B, C, r, color, 2);
  }
  function folded(ring, eave, rise, color) {
    // The subdivision stays inside non-convex wings. Shared triangle
    // midpoints have identical heights measured from the nearest outer edge.
    const peak = p => {
      let d2 = Infinity;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i],
          b = ring[(i + 1) % ring.length];
        const dx = b.x - a.x,
          dz = b.y - a.y;
        const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dz) / (dx * dx + dz * dz));
        d2 = Math.min(d2, (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dz) ** 2);
      }
      return point(p, eave + Math.min(rise, Math.sqrt(d2) * 0.46));
    };
    for (const ids of T.ShapeUtils.triangulateShape(ring, [])) {
      const corners = ids.map(i => ring[i]);
      const center = peak(
        new T.Vector2()
          .add(corners[0])
          .add(corners[1])
          .add(corners[2])
          .multiplyScalar(1 / 3)
      );
      const mid = corners.map((p, i) => peak(halfway(p, corners[(i + 1) % 3])));
      for (let j = 0; j < 3; j++) {
        const p = point(corners[j], eave);
        triangle(p, mid[j], center, color, 2);
        triangle(p, center, mid[(j + 2) % 3], color, 2);
      }
    }
  }
  // Extruded trim, stairs, railings and posts in the wall's local frame.
  function frame(a, b) {
    const l = a.distanceTo(b);
    const dx = (b.x - a.x) / l,
      dz = (b.y - a.y) / l;
    function pt(x, y, z) {
      return [a.x + x * dx - z * dz, y, a.y + x * dz + z * dx];
    }
    function slab(x0, x1, y, h, back, front, col) {
      const A = pt(x0, y, back),
        B = pt(x1, y, back),
        C = pt(x1, y, front),
        D = pt(x0, y, front);
      const E = pt(x0, y + h, back),
        F = pt(x1, y + h, back),
        G = pt(x1, y + h, front),
        H = pt(x0, y + h, front);
      quad(A, D, H, E, col);
      quad(C, B, F, G, col);
      quad(D, C, G, H, col);
      quad(E, F, G, H, col);
      if (back > 0) quad(A, B, F, E, col);
      quad(A, B, C, D, col);
    }
    return { l, dx, slab };
  }
  function house(b) {
    const ring = polygon(b, 3, 0.5);
    const heights = ring.map(p => data.height(p.x, p.y));
    const floor = Math.max(...heights) + 0.065;
    const foot = Math.min(...heights) - 0.58;
    const H = b[0] / 10;
    const span = Math.sqrt(Math.abs(T.ShapeUtils.area(ring)));
    const seed = Math.abs(b[3] * 5 + b[4] * 7);
    const paint = plaster[seed % plaster.length];
    const roof = roofPaint[b[1]];
    const terrace = terraceRoof(b[1]);
    const rise = terrace ? 0 : Math.min(Math.max(0.26, H - 2.67), span * 0.158, H * 0.3, 2.95);
    const eave = floor + H - rise;
    const levels = Math.max(1, Math.round((H - rise) / 3.08));
    const storey = (eave - floor) / levels;
    const coastal = Math.abs(data.coast(ring[0].x) - ring[0].y) < 150;
    const bright = 0xe9e1d3;
    if (terrace) flat(ring, eave, roof);
    else if (ring.length === 4) hip(ring, eave, rise, roof);
    else folded(ring, eave, rise, roof);
    if (detail && b[1] === 6) {
      // The large roof immediately west of Kabalana has two rows of
      // dark rectangles on the reference. Only their plan is observed.
      const { slab } = frame(new T.Vector2(-1618, 115.5), new T.Vector2(-1601, 112.85));
      for (const z of [-2.2, 1.65])
        for (let j = 0; j < 5; j++) {
          const x = j * 3.32;
          slab(x - 0.1, x + 1.9, eave, 0.35, z - 0.12, z + 1.27, 0x5d5547);
          slab(x, x + 1.8, eave + 0.35, 0.08, z, z + 1.15, 0x26373e);
        }
    }
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length];
      const { l, dx, slab } = frame(a, b);
      const count = l > 2.35 ? Math.max(1, Math.round(l / (3.25 + 0.16 * (seed % 7)))) : 0;
      const middle = halfway(a, b);
      const street = data.road(middle.x) - middle.y;
      const frontage = Math.abs(street) < 19 && dx * Math.sign(street) > 0.54 && l > 3.4;
      const shop = frontage && middle.x > -95 && middle.x < 480;
      const veranda = l >= 6.1 && coastal && (dx > 0.35 || (frontage && levels > 3));
      const style = shop ? 1.3 : veranda ? 1.2 : 1 + 0.025 * (seed % 5);
      quad(
        point(a, foot),
        point(b, foot),
        point(b, eave),
        point(a, eave),
        paint,
        count ? style : 0,
        count,
        (foot - floor) / storey,
        levels
      );
      if (!detail || l < 0.58) continue;
      slab(-0.02, l + 0.02, eave - 0.19, 0.18, -0.02, terrace ? 0.24 : 0.4, terrace ? bright : 0x614032);
      if (terrace) slab(0, l, eave - 0.01, 0.32, -0.1, 0.08, paint);
      if (shop && Math.abs(street) > 5.85) {
        const y = floor + storey * 0.786;
        const tint = awnings[seed % awnings.length];
        const reach = Math.min(1.72, Math.abs(street) - 5.6);
        slab(0.04, l - 0.04, y, 0.122, -0.06, reach, tint);
        slab(0.04, l - 0.04, y - 0.213, 0.22, reach - 0.062, reach, tint);
        slab(0.04, l - 0.04, y - 0.19, 0.035, reach, reach + 0.024, bright);
        slab(0.05, l - 0.05, floor - 0.105, 0.13, 0, reach, 0x9e9384);
      }
      if (veranda) {
        const width = Math.min(1.38, l * 0.143);
        for (let j = 0; j <= levels; j++) {
          const y = floor + j * storey;
          slab(0.04, l - 0.04, y - 0.175, 0.17, -0.06, width + 0.08, bright);
          if (!j || j === levels) continue;
          slab(0.13, l - 0.13, y, 0.34, width - 0.16, width, paint);
          slab(0.13, l - 0.13, y + 0.86, 0.07, width - 0.1, width, 0x574438);
          for (let x = 0.3; x < l - 0.1; x += 0.66)
            slab(x, x + 0.042, y + 0.34, 0.52, width - 0.08, width - 0.04, 0x574438);
        }
        for (let j = 0; j <= count; j++) {
          const x = 0.196 + ((l - 0.392) * j) / count;
          slab(x - 0.112, x + 0.112, foot, eave - foot, width - 0.25, width, bright);
        }
      } else if (count && !shop && l > 3.6 && (dx > -0.25 || frontage)) {
        // A shaded entrance and a painted masonry plinth.
        const center = (l * (Math.floor(count * 0.5) + 0.5)) / count;
        slab(center - 0.67, center + 0.67, floor, 0.76 * storey, 0, 0.05, 0x554237);
        slab(center - 1.17, center + 1.17, floor - 0.2, 0.235, 0, 0.69, 0x928576);
        slab(center - 1.08, center + 1.08, floor + 0.79 * storey, 0.106, -0.02, 0.82, roof);
      }
    }
  }
  function pool(row) {
    const ring = polygon(row, 0, 1);
    const y = Math.max(...ring.map(p => data.height(p.x, p.y))) + 0.112;
    flat(ring, y, 0x288e9e, 3);
    for (let i = 0; i < ring.length; i++) {
      const { slab, l } = frame(ring[i], ring[(i + 1) % ring.length]);
      slab(-0.21, l + 0.21, y - 0.85, 0.92, -0.15, 0.45, 0xe3d6bc);
    }
  }
  function finish() {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new T.Uint8BufferAttribute(colors, 3, true));
    geometry.setAttribute('surface', new T.Float32BufferAttribute(face, 3));
    geometry.setIndex(indices);
    return geometry;
  }
  return { house, pool, finish };
}

export function buildings(data, uniforms) {
  const material = new T.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    vertexColors: true,
    side: T.DoubleSide,
  });
  const root = new T.Group(),
    cells = new Map(),
    size = 160;
  function cell(x, z) {
    const i = Math.floor(x / size),
      j = Math.floor(z / size),
      id = i + 1000 * j;
    if (!cells.has(id))
      cells.set(id, {
        center: new T.Vector3((i + 0.5) * size, 10, (j + 0.5) * size),
        homes: [],
        pools: [],
        meshes: [],
      });
    return cells.get(id);
  }
  const towers = new Set((data.map.towers || []).map(t => t.building));
  data.map.buildings.forEach((b, i) => {
    if (!towers.has(i) && !(b[2] & 128)) cell(b[3] / 2, b[4] / 2).homes.push(b);
  });
  for (const p of data.map.pools) cell(p[0], p[1]).pools.push(p);
  const sphere = new T.Sphere();
  let tick = 0;
  function update(v, frustum, moving) {
    ++tick;
    sphere.radius = 222 + v.range * 0.15;
    for (const c of cells.values()) {
      const d = Math.hypot(c.center.x - v.x, c.center.z - v.z);
      sphere.center.copy(c.center);
      for (const m of c.meshes) if (m) m.visible = false;
      if (v.range * 0.45 + d > 2910 || d > 850 + v.range * 2.74 || !frustum.intersectsSphere(sphere)) {
        // Bound memory during a tour of the whole district.
        if (tick - c.last > 26) {
          for (const m of c.meshes)
            if (m) {
              root.remove(m);
              m.geometry.dispose();
            }
          c.meshes = [];
          c.last = undefined;
        }
        continue;
      }
      c.last = tick;
      const detail = Number(!moving && d + v.range * 0.6 < 328);
      if (!c.meshes[detail]) {
        const build = meshBuilder(data, detail);
        for (const b of c.homes) build.house(b);
        for (const p of c.pools) build.pool(p);
        c.meshes[detail] = new T.Mesh(build.finish(), material);
        root.add(c.meshes[detail]);
      }
      c.meshes[detail].visible = true;
    }
  }
  return { root, update };
}
