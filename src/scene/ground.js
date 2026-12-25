import * as T from '../../vendor/three/three.module.min.js';
import { clamp, mix, smooth } from '../geo.js';
import { common, coverGL, texture, gridTexture, dataTexture, uniform } from './common.js';
import { groundPaint } from './plan.js';
import { sunGL } from './light.js';

const W = 3584,
  H = 2048,
  step = 4;

// Southernmost crossing of the mainland, A2 or Coastal Line, for camera targets.
export function section(x, rings, start = 0, below = Infinity) {
  let top = -Infinity;
  for (const p of rings)
    for (let i = start + 2; i < p.length; i += 2) {
      if (p[i] > x === p[i - 2] > x) continue;
      const k = (x - p[i - 2]) / (p[i] - p[i - 2]);
      const z = mix(p[i - 1], p[i + 1], k);
      if (z < below) top = Math.max(top, z);
    }
  return top;
}

function readDistance(shore, x, z) {
  const u = clamp((x + 6144) / step - 0.5, 0, W - 1.0001);
  const v = clamp((z + 4608) / step - 0.5, 0, H - 1.0001);
  const i = Math.floor(v) * W + Math.floor(u),
    fx = u % 1;
  return mix(mix(shore[i], shore[i + 1], fx), mix(shore[i + W], shore[i + W + 1], fx), v % 1) * 2 - 128;
}

function readHeight(grid, x, z) {
  const u = clamp((x + 6144) / 32, 0, 447.99),
    v = clamp((z + 4608) / 32, 0, 255.99);
  const i = Math.floor(v) * 449 + Math.floor(u),
    fx = u % 1;
  return mix(mix(grid[i], grid[i + 1], fx), mix(grid[i + 449], grid[i + 450], fx), v % 1) / 3;
}

export function groundData(map, hills, depth, shore, { edge, cover, canopy } = {}) {
  const main = map.road.filter(r => r[0] === 3);
  const outline = new Float32Array(W);
  const roads = new Float32Array(W),
    split = new Float32Array(W),
    rail = new Float32Array(W);
  for (let i = 0; i < W; i++) {
    const x = i * 4 - 6144 + 2;
    const z = section(x, [map.land[0]]);
    outline[i] = z;
    roads[i] = section(x, main, 1);
    // At both highway bridges the OSM centre lines split into two
    // carriageways. Follow their midpoint and retain the real separation.
    if ((x >= -3375 && x <= -2795) || (x >= 2123 && x <= 2540)) {
      const other = section(x, main, 1, roads[i] - 0.1);
      if (roads[i] - other < 24) {
        split[i] = (roads[i] - other) / 2;
        roads[i] -= split[i];
      }
    }
    rail[i] = section(x, map.rail, 1);
  }
  // Short gaps in OSM road segments (e.g. bridge endpoints).
  for (const path of [roads, rail]) {
    let start = -1;
    for (let i = 0; i < W; i++) {
      if (!Number.isFinite(path[i])) continue;
      if (start >= 0 && i - start > 1 && i - start < 12) {
        for (let j = start + 1; j < i; j++) path[j] = mix(path[start], path[i], (j - start) / (i - start));
      }
      start = i;
    }
  }
  const lookup = (r, x) => {
    const u = clamp((x + 6144) / 4 - 0.5, 0, W - 1.0001),
      i = Math.floor(u);
    return mix(r[i], r[i + 1], u % 1);
  };
  // The regional wave front tracks the mainland smoothed over ~100 m,
  // independently of the precise shore used to place objects and the camera.
  const broad = outline.map((_, i) => {
    let level = 0,
      mass = 0;
    for (let k = -14; k <= 14; k++) {
      const z = outline[i + k];
      if (!Number.isFinite(z)) continue;
      const weight = 15 - Math.abs(k);
      level += z * weight;
      mass += weight;
    }
    return mass ? level / mass : 0;
  });
  const coast = x => lookup(outline, x),
    wavefront = x => lookup(broad, x),
    road = x => lookup(roads, x),
    median = x => lookup(split, x),
    track = x => lookup(rail, x);
  // Pixel centres and the two-column overlap match scripts/map/surfaces.py.
  // Never project an island into the mainland's one-dimensional profile.
  function sample(x, z, channel) {
    const rough = channel ? 0 : readDistance(shore, x, z);
    if (!edge || Math.abs(rough) >= 31) return rough;
    let u = (x + 4608) / 1.5,
      v = (z + 480) / 1.5;
    const margin = Math.min(u, 7166 - u, v, 640 - v);
    if (margin < 1) return rough;
    if (u >= 3583) {
      u -= 3582;
      v += 640;
    }
    u -= 0.5;
    v -= 0.5;
    const i = 4 * (Math.floor(v) * W + Math.floor(u)) + channel,
      j = i + 4 * W;
    const value = mix(mix(edge[i], edge[i + 4], u % 1), mix(edge[j], edge[j + 4], u % 1), v % 1);
    const fine = (value - 128) / (channel ? 127 : 4);
    return mix(rough, fine, smooth(1, 10, margin) * (1 - smooth(23, 31, Math.abs(rough))));
  }
  const distance = (x, z) => sample(x, z, 0);
  const surface = (x, z) => sample(x, z, 1);
  function height(x, z) {
    const d = -distance(x, z);
    const sand = smooth(0, 0.76, surface(x, z));
    const berm = mix(2.42 * smooth(-0.2, 9.5, d) + Math.min(0, d * 0.31), Math.min(2.42, d * 0.082), sand);
    const shelf = mix(berm, 2.52, smooth(19, 34, d));
    // Low raised platforms at the promontory and the offshore rock.
    const head = 1 - smooth(44, 99, Math.hypot(x - 1121, z - 256));
    const islet = 1 - smooth(52, 80, Math.hypot(x - 2286, z - 353));
    const ridge =
      islet && 4.38 + 0.81 * Math.sin(x * 0.14 + z * 0.38) + 0.36 * Math.sin(x * 0.32 - z * 0.25);
    const bank = shelf + (2.9 * head + ridge * islet * (1 - 0.89 * sand)) * smooth(0, 15, d);
    const inland = Math.max(2.4, readHeight(hills, x, z) - 5);
    return mix(bank, inland, smooth(56, 184, d)) + 0.055;
  }
  return {
    map,
    shore,
    hills,
    depth,
    edge,
    cover,
    canopy,
    distance,
    height,
    surface,
    coast,
    wavefront,
    road,
    median,
    track,
  };
}

export const coastGL = /* glsl */ `
  ${coverGL}
  uniform sampler2D shoreMap,hillsMap,depthMap,edgeMap;
  vec2 demUV(vec2 p){return (groundUV(p)*vec2(448.,256.)+.5)/vec2(449.,257.);}
  // x: signed metres (positive water). y: rock -1, soil 0, beach +1.
  vec4 coastDetail(vec2 p){
    float rough=textureLod(shoreMap,groundUV(p),0.).r*510.-128.;
    vec2 uv=(p+vec2(4608.,480.))/1.5;
    vec2 margin=min(uv,vec2(7166.,640.)-uv);
    float t=smoothstep(1.,10.,min(margin.x,margin.y));
    if(t==0.)return vec4(rough,0.,0.,0.);
    if(uv.x>=3583.)uv+=vec2(-3582.,640.);
    vec4 raw=texture2D(edgeMap,uv/vec2(3584.,1280.));
    vec2 local=(raw.rg*255.-128.)/vec2(4.,127.);
    return vec4(mix(rough,local.x,t*(1.-smoothstep(23.,31.,abs(rough)))),t*local.y,t*raw.ba);
  }
  vec2 shoreSample(vec2 p){return coastDetail(p).xy;}
  float distanceToLand(vec2 p){return shoreSample(p).x;}
  float groundLevel(vec2 p,vec2 shore){
    float d=-shore.x;
    float sand=smoothstep(0.,.76,shore.y);
    float berm=mix(2.42*smoothstep(-.2,9.5,d)+min(0.,d*.31),min(2.42,d*.082),sand);
    float shelf=mix(berm,2.52,smoothstep(19.,34.,d));
    float head=1.-smoothstep(44.,99.,length(p-vec2(1121.,256.)));
    float islet=1.-smoothstep(52.,80.,length(p-vec2(2286.,353.)));
    float ridge=4.38+.81*sin(dot(p,vec2(.14,.38)))+.36*sin(dot(p,vec2(.32,-.25)));
    float bank=shelf+(2.9*head+ridge*islet*(1.-.89*sand))*smoothstep(0.,15.,d);
    float summit=max(2.4,texture2D(hillsMap,demUV(p)).r*85.-5.);
    return mix(bank,summit,smoothstep(56.,184.,d))+.055;
  }
`;

export function makeGround(data, uniforms) {
  const edge = new T.DataTexture(data.edge, 3584, 1280);
  edge.magFilter = edge.minFilter = T.LinearFilter;
  edge.needsUpdate = true;
  Object.assign(uniforms, {
    edgeMap: uniform(edge),
    coverMap: uniform(dataTexture(data.cover, 1792, 1024)),
    shoreMap: uniform(gridTexture(data.shore, W, H)),
    hillsMap: uniform(gridTexture(data.hills, 449, 257)),
    depthMap: uniform(gridTexture(data.depth, 449, 257)),
    landMap: uniform(texture(groundPaint(data))),
  });
  const mat = new T.ShaderMaterial({
    uniforms,
    side: T.DoubleSide,
    vertexShader:
      coastGL +
      `
      varying vec3 vWorld;
      varying vec2 vUV;
      void main(){
        vec2 p=(modelMatrix*vec4(position,1.)).xz;
        vec2 shore=shoreSample(p);
        vUV=groundUV(p);
        vWorld=vec3(p.x,groundLevel(p,shore)+position.y,p.y);
        gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
      }`,
    fragmentShader:
      common +
      coastGL +
      sunGL +
      `
      uniform sampler2D landMap;
      varying vec3 vWorld;
      varying vec2 vUV;
      void main(){
        vec2 p=vWorld.xz;
        vec4 shore=coastDetail(p);
        float d=shore.x;
        if(d>1.8)discard;
        vec4 n=texture2D(noiseMap,p*.00142);
        vec4 f=texture2D(noiseMap,p*.019);
        vec4 q=texture2D(noiseMap,p*.00453);
        vec3 base=texture2D(landMap,vUV).rgb;
        vec4 grit=texture2D(noiseMap,p*.125);
        float detail=1.-smoothstep(330.,1060.,length(vWorld-cameraPosition));
        vec2 measured=texture2D(coverMap,vUV).rg;
        float veg=measured.r;
        float grass=smoothstep(.19,.62,veg+.22*(f.r-.5)+.2*(q.a-.5));
        vec3 soil=mix(vec3(.48,.412,.303),vec3(.735,.627,.434),q.r);
        vec3 green=mix(vec3(.19,.292,.128),vec3(.419,.492,.182),.57*f.a+.43*q.r);
        vec3 organic=mix(soil,green,grass);
        base=mix(base,organic,.65*detail*(1.-smoothstep(421.,478.,abs(p.y))));
        base=mix(base,mix(vec3(.105,.209,.113),vec3(.37,.437,.159),f.r),shore.w*.87);
        float paved=smoothstep(.275,.565,shore.z);
        vec3 gravel=mix(vec3(.664,.593,.476),vec3(.412,.399,.36),smoothstep(.612,.944,shore.z));
        base=mix(base,gravel,paved*detail);
        base*=.777+.098*q.r+.158*f.r+.083*q.a+.048*n.a+.102*grit.a;
        float cover=canopyShade(measured)*(.98-.34*detail)*(1.-.52*paved*detail);
        base*=mix(vec3(.94,.94,.98),vec3(.515,.608,.703),cover);
        float wet=1.-smoothstep(-.12,4.,-d+.95*f.a);
        vec3 sand=mix(vec3(.671,.54,.416),vec3(.878,.769,.594),smoothstep(.0,10.,-d+1.6*f.a));
        sand*=.863+.071*q.a+.063*f.a+.044*n.r+.111*grit.r;
        float wrack=1.-smoothstep(.0,.6,abs(d+5.+.94*n.r+f.a));
        sand*=1.-.126*wrack*smoothstep(.22,.71,f.r);
        vec3 stone=mix(vec3(.253,.225,.211),vec3(.457,.378,.299),.62*f.a+.38*q.r);
        stone*=1.-.31*wet;
        float grain=(q.r-.5)*.24+(f.r-.5)*.33;
        base=mix(base,sand,smoothstep(.04,.67,shore.y+grain));
        base=mix(base,stone,smoothstep(.07,.6,-shore.y-grain));
        vec3 N=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
        N=normalize(mix(N,vec3(0.,1.,0.),.43)+vec3(grit.g-.5,0.,grit.b-.5)*.084*detail);
        vec3 color=lit(vWorld,N,base)+vec3(.1,.13,.15)*wet*day*pow(1.-sat(dot(N,normalize(cameraPosition-vWorld))),2.);
        gl_FragColor=vec4(atm(color,vWorld),1.);
      }`,
  });
  const root = new T.Group();
  const tiles = new Map();
  // A one-cell vertical skirt closes the seam between neighbouring levels.
  function tile(depth, spacing) {
    const key = depth + '/' + spacing;
    if (tiles.has(key)) return tiles.get(key);
    const nx = Math.round(256 / spacing),
      nz = Math.round(depth / spacing);
    const geo = new T.PlaneGeometry(256, depth, nx + 2, nz + 2).rotateX(-Math.PI / 2);
    const position = geo.getAttribute('position');
    for (let j = -1; j <= nz + 1; j++) {
      for (let i = -1; i <= nx + 1; i++) {
        const border = i < 0 || j < 0 || i > nx || j > nz;
        position.setXYZ(
          (j + 1) * (nx + 3) + i + 1,
          clamp(i, 0, nx) * spacing - 128,
          border ? -4 : 0,
          clamp(j, 0, nz) * spacing - depth / 2
        );
      }
    }
    tiles.set(key, geo);
    return geo;
  }
  for (let i = 0; i < (W * 4) / 256; i++) {
    const x = i * 256 - 6016;
    for (const [a, b, step] of [
      [-4608, -1024, 32],
      [-1024, -512, 8],
      [-512, -256, 2],
      [-256, 0, 2],
      [0, 256, 2],
      [256, 512, 2],
      [512, 1024, 8],
      [1024, 3584, 32],
    ]) {
      const mesh = new T.Mesh(tile(b - a, 16), mat);
      mesh.renderOrder = -8;
      mesh.position.set(x, 0, (a + b) / 2);
      mesh.userData = { step, depth: b - a };
      root.add(mesh);
    }
  }
  function update(v) {
    for (const mesh of root.children) {
      const { depth, step } = mesh.userData;
      const { x, z } = mesh.position;
      const d = Math.hypot(
        Math.max(0, Math.abs(x - v.x) - 128),
        Math.max(0, Math.abs(z - v.z) - depth / 2)
      );
      // When the horizon is in frame, retain coarse relief behind the
      // lagoon. Otherwise the far shore breaks up into strips of sky.
      const detailed = d < v.range * 3.35 + 594;
      mesh.visible = detailed || (v.pitch < 0.51 && d < 4500);
      if (!mesh.visible) continue;
      const metric = d + v.range * 0.54;
      const spacing = !detailed ? 32 : metric < 182 ? 2 : metric < 470 ? 4 : metric < 2050 ? 8 : 16;
      mesh.geometry = tile(depth, Math.max(step, spacing));
    }
  }
  return { root, update };
}
