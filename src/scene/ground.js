import * as T from '../../vendor/three/three.module.min.js';
import { clamp, mix, smooth } from '../geo.js';
import { common, paint, path, randomSeed, texture, gridTexture, uniform } from './common.js';

const W = 3584,
  H = 2048,
  step = 4;
import { sunGL } from './light.js';

// Southern edge of the mainland. Keep islands and enclosed water
// from the 2-D distance field, use these vectors for sub-cell beach detail.
export function section(x, rings, start = 0) {
  let top = -Infinity;
  for (const p of rings)
    for (let i = start + 2; i < p.length; i += 2) {
      if (p[i] > x === p[i - 2] > x) continue;
      const k = (x - p[i - 2]) / (p[i] - p[i - 2]);
      top = Math.max(top, mix(p[i - 1], p[i + 1], k));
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

export function groundData(map, hills, depth, shore) {
  const main = map.road.filter(r => r[0] === 3);
  const edge = new Float32Array(W);
  const roads = new Float32Array(W),
    rail = new Float32Array(W);
  const pack = new Uint8Array(W * 4);
  for (let i = 0; i < W; i++) {
    const x = i * 4 - 6144 + 2;
    const z = section(x, [map.land[0]]);
    const scaled = clamp(Math.round((z + 2048) * 16), 0, 65535);
    pack[i * 4] = Math.floor(scaled / 256);
    pack[i * 4 + 1] = scaled % 256;
    pack[i * 4 + 2] = Number.isFinite(z) ? 255 : 0;
    pack[i * 4 + 3] = 255;
    edge[i] = scaled / 16 - 2048;
    roads[i] = section(x, main, 1);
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
  const coast = x => lookup(edge, x),
    road = x => lookup(roads, x),
    track = x => lookup(rail, x);
  const distance = (x, z) => {
    const rough = readDistance(shore, x, z),
      d = z - coast(x);
    return mix(rough, d, (1 - smooth(5, 15, Math.abs(d - rough))) * (1 - smooth(23, 45, Math.abs(d))));
  };
  const height = (x, z) => {
    const d = -distance(x, z);
    const terrace = mix(d * 0.095, 2.25, smooth(16, 28, d));
    return mix(terrace, Math.max(1.7, readHeight(hills, x, z)), smooth(69, 220, d)) + 0.06;
  };
  const profile = new T.DataTexture(pack, W, 1);
  profile.magFilter = profile.minFilter = T.LinearFilter;
  profile.needsUpdate = true;
  return { map, shore, hills, depth, distance, height, coast, road, track, profile };
}

export const coastGL = /* glsl */ `
  uniform sampler2D shoreMap,hillsMap,depthMap,profileMap;
  vec2 groundUV(vec2 p){return (p+vec2(6144.,4608.))/vec2(14336.,8192.);}
  vec2 demUV(vec2 p){return (groundUV(p)*vec2(448.,256.)+.5)/vec2(449.,257.);}
  float distanceToLand(vec2 p){
    vec2 uv=groundUV(p);
    float rough=texture2D(shoreMap,uv).r*510.-128.;
    vec2 profile=texture2D(profileMap,vec2(uv.x,.5)).rg;
    float d=p.y-dot(profile,vec2(4080.,15.9375))+2048.;
    return mix(rough,d,(1.-smoothstep(5.,15.,abs(d-rough)))*(1.-smoothstep(23.,45.,abs(d))));
  }
  float groundLevel(vec2 p,float d){
    float summit = texture2D(hillsMap,demUV(p)).r*85.;
    float terrace=mix(-d*.095,2.25,smoothstep(16.,28.,-d));
    return mix(terrace,max(1.7,summit),smoothstep(69.,220.,-d))+.06;
  }
`;

function groundPaint(data) {
  const { map } = data,
    random = randomSeed(123);
  const ctx = paint(W / 2, H / 2);
  ctx.fillStyle = '#8eb35e';
  ctx.fillRect(0, 0, W, H);
  ctx.setTransform(0.125, 0, 0, 0.125, 768, 576);
  // Areas of coconut canopy and patches of grass.
  const greens = ['#91b949', '#bad157', '#8baa43', '#56a052', '#acc95a', '#ced76a', '#7fbc58', '#70a757'];
  for (let i = 0; i < 14300; i++) {
    const x = random() * 14336 - 6144,
      z = random() * 5750 - 4608;
    const r = 35 + random() * 100;
    ctx.fillStyle = greens[(random() * greens.length) | 0] + 'aa';
    ctx.save();
    ctx.translate(x, z);
    ctx.rotate(0.55 * random() - 0.275);
    ctx.fillRect(-r * 0.36, -r * 0.52, r * 0.72, r * 0.91);
    ctx.restore();
  }
  for (const p of map.field) {
    ctx.fillStyle = '#b9ce65';
    path(ctx, p);
    ctx.fill();
  }
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const p of map.rail) {
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#535741';
    path(ctx, p, 1);
    ctx.stroke();
  }
  for (const p of map.road) {
    path(ctx, p, 1);
    ctx.strokeStyle = '#ad9e74';
    ctx.lineWidth = [0, 5, 8, 15][p[0]];
    ctx.stroke();
    ctx.strokeStyle = p[0] === 3 ? '#686b75' : '#e8cb8f';
    ctx.lineWidth = [0, 3, 6, 11][p[0]];
    ctx.stroke();
  }
  for (const [x, z, w, h, angle] of map.houses) {
    if (z > data.coast(x) - 160) continue;
    ctx.save();
    ctx.translate(x, z);
    ctx.rotate((angle * Math.PI) / 180);
    ctx.fillStyle = '#24432e';
    ctx.fillRect(-w * 0.5 - 3, -h * 0.5 - 4, w + 6, h + 7);
    ctx.fillStyle = random() > 0.37 ? '#b7643b' : '#c3c0a1';
    ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
    ctx.restore();
  }
  return ctx;
}

export function makeGround(data, uniforms) {
  const ctx = groundPaint(data);
  Object.assign(uniforms, {
    profileMap: uniform(data.profile),
    shoreMap: uniform(gridTexture(data.shore, W, H)),
    hillsMap: uniform(gridTexture(data.hills, 449, 257)),
    depthMap: uniform(gridTexture(data.depth, 449, 257)),
    landMap: uniform(texture(ctx.canvas)),
  });
  const mat = new T.ShaderMaterial({
    uniforms,
    vertexShader:
      coastGL +
      `
      varying vec3 vWorld;
      varying vec2 vUV;
      void main(){
        vec2 p=(modelMatrix*vec4(position,1.)).xz;
        float d=distanceToLand(p);
        vUV=groundUV(p);
        vWorld=vec3(p.x,groundLevel(p,d),p.y);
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
        float d=distanceToLand(p);
        if(d>1.8)discard;
        vec4 n=texture2D(noiseMap,p*.00142);
        vec4 f=texture2D(noiseMap,p*.019);
        vec4 q=texture2D(noiseMap,p*.00453);
        vec3 base=texture2D(landMap,vUV).rgb;
        float sandWidth=18.+11.*smoothstep(.15,.83,n.r);
        vec3 sand=mix(vec3(.918,.648,.416),vec3(1.,.817,.557),smoothstep(-2.,12.,-d+.9*f.a));
        sand*=.98+.038*q.a+.022*f.a+.018*n.r;
        float wet=1.-smoothstep(-.05,4.,-d+.8*f.a);
        sand=mix(sand,vec3(.813,.656,.478),wet*.73);
        base*=.917+.05*q.r+.081*f.r+.048*q.a+.024*n.a;
        base=mix(base,sand,smoothstep(-sandWidth-6.,-sandWidth+3.,d+4.*q.r));
        vec3 N=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
        vec3 color=lit(vWorld,N,base)*mix(.972,.875,smoothstep(-30.,-17.,d))+vec3(.09,.15,.19)*wet*day*pow(1.-sat(dot(N,normalize(cameraPosition-vWorld))),2.);
        gl_FragColor=vec4(atm(color,vWorld),1.);
      }`,
  });
  const root = new T.Group();
  // Local tiles keep a continuous beach profile without drawing the
  // whole coastline at close range. Grid vertices follow the same heights
  // used by the road and the buildings.
  const tiles = new Map();
  function tile(depth, dx, dz) {
    const key = [depth, dx, dz].join('-');
    if (!tiles.has(key)) {
      tiles.set(key, new T.PlaneGeometry(512, depth, 512 / dx, depth / dz).rotateX(-Math.PI / 2));
    }
    return tiles.get(key);
  }
  for (let i = 0; i < 28; i++) {
    const x = i * 512 - 5888;
    for (const [a, b, dz] of [
      [-4608, -768, 96],
      [-768, -384, 24],
      [-384, 0, 8],
      [0, 384, 4],
      [384, 768, 24],
      [768, 3584, 128],
    ]) {
      const dx = a === 0 || a === -384 ? 4 : a === -768 || a === 384 ? 16 : 32;
      const full = tile(b - a, dx, dz),
        far = tile(b - a, Math.max(16, dx), Math.max(16, dz));
      const mesh = new T.Mesh(far, mat);
      mesh.renderOrder = -8;
      mesh.position.set(x, 0, (b + a) * 0.5);
      mesh.userData = { x, z: (b + a) / 2, offset: Math.hypot(256, (b - a) * 0.5), full, far };
      root.add(mesh);
    }
  }
  function update(v) {
    for (const mesh of root.children) {
      const { x, z, offset, full, far } = mesh.userData;
      const d = Math.hypot(x - v.x, z - v.z) - offset;
      mesh.visible = d < v.range * 3.35 + 594;
      mesh.geometry = d + v.range * 0.67 < 315 ? full : far;
    }
  }
  return { root, ctx, update };
}
