import * as T from '../../vendor/three/three.module.min.js';
import { clamp } from '../geo.js';

export function randomSeed(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let v = Math.imul(s ^ (s >>> 15), 1 | s);
    v ^= v + Math.imul(v ^ (v >>> 7), 61 | v);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

export function paint(width, height) {
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  // Rasterize the static map once on the CPU. Reading back tens of
  // thousands of tiny shapes from a GPU canvas stalls the WebGL upload.
  return el.getContext('2d', { alpha: false, willReadFrequently: true });
}
export function texture(source) {
  const t = new T.CanvasTexture(source);
  t.flipY = false;
  t.anisotropy = 1;
  return t;
}

export function dataTexture(data, w, h, format = T.RGBAFormat) {
  const t = new T.DataTexture(data, w, h, format);
  t.magFilter = T.LinearFilter;
  t.minFilter = T.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export function gridTexture(data, w, h) {
  return dataTexture(data, w, h, T.RedFormat);
}

// Tileable, multi-scale noise for clouds, whitewater and fine surface ripples.
// R contains fBm; GB are two derivatives, A is a band-limited random field.
export function noiseTile(size = 512) {
  const rng = randomSeed(937164),
    n = size * size;
  const bytes = new Uint8Array(n * 4);
  const a = new Float32Array(n),
    b = new Float32Array(n);
  function octave(field, width, amp) {
    const grid = Float32Array.from({ length: width * width }, () => rng() - 0.5);
    for (let y = 0; y < size; y++) {
      const t = (y * width) / size,
        v = t | 0,
        bot = v * width,
        top = ((v + 1) % width) * width;
      const dv = (t - v) ** 2 * (3 - 2 * (t - v));
      for (let x = 0; x < size; x++) {
        const s = (x * width) / size,
          u = s | 0,
          u1 = (u + 1) % width;
        const du = (s - u) ** 2 * (3 - 2 * (s - u));
        const first = grid[bot + u] * (1 - du) + grid[bot + u1] * du;
        const second = grid[top + u] * (1 - du) + grid[top + u1] * du;
        field[y * size + x] += (first + (second - first) * dv) * amp;
      }
    }
  }
  for (const [w, p] of [
    [8, 0.76],
    [16, 0.5],
    [32, 0.36],
    [64, 0.24],
    [128, 0.16],
    [256, 0.1],
    [512, 0.05],
  ])
    octave(a, w, p);
  for (const [w, p] of [
    [32, 0.55],
    [64, 0.55],
    [128, 0.37],
    [256, 0.21],
    [512, 0.11],
  ])
    octave(b, w, p);
  const sample = (x, y) => b[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      bytes[i * 4] = clamp(a[i] + 0.5) * 255;
      bytes[i * 4 + 1] = clamp(0.5 + (sample(x + 1, y) - sample(x - 1, y)) * 1.45) * 255;
      bytes[i * 4 + 2] = clamp(0.5 + (sample(x, y + 1) - sample(x, y - 1)) * 1.45) * 255;
      bytes[i * 4 + 3] = clamp(b[i] + 0.5) * 255;
    }
  const t = dataTexture(bytes, size, size);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  return t;
}

export function path(ctx, ring, first = 0) {
  ctx.beginPath();
  ctx.moveTo(ring[first], ring[first + 1]);
  for (let i = first + 2; i < ring.length; i += 2) ctx.lineTo(ring[i], ring[i + 1]);
}
export function uniform(value) {
  return { value };
}
// Use the measured vegetation and albedo as a continuous proxy for
// canopy shading, including beyond the local sun-shadow projection.
export const coverGL = /* glsl */ `
  uniform sampler2D coverMap;
  vec2 groundUV(vec2 p){return (p+vec2(6144.,4608.))/vec2(14336.,8192.);}
  float canopyShade(vec2 measured){
    return smoothstep(.16,.88,.79*measured.r+.21*(1.-measured.g));
  }
`;

export const common = /* glsl */ `
uniform vec3 sun, skyLow, fogTint, sunlight;
uniform float time, day, warm, range, island, cloud;
uniform sampler2D noiseMap;
const float TAU = 6.28318530718;
const float PI = 3.14159265359;
float sat(float v){return clamp(v,0.,1.);}
vec3 atm(vec3 rgb, vec3 point){
  vec3 ray = point-cameraPosition;
  float dist=length(ray);
  float delta=max(0.,dist-.86*range);
  float fg=1.-exp(-pow(delta/(298.+range*1.68),1.5));
  fg*=mix(.91,.42,smoothstep(520.,3000.,range));
  fg=mix(fg,.14,island);
  float glow=pow(max(0.,dot(ray/dist,sun)),6.);
  return mix(rgb,fogTint+glow*vec3(.3,.19,.09)*day,sat(fg));
}
vec3 skyColor(vec3 ray){
  float up=max(0.,ray.y);
  vec3 skyHigh=mix(vec3(.012,.036,.11),vec3(.12,.56,.91),day);
  skyHigh=mix(skyHigh,vec3(.27,.26,.56),warm*.6);
  vec3 col=mix(skyLow,skyHigh,smoothstep(0.,.68,pow(up,.8)));
  float ds=clamp(dot(ray,sun),0.,1.);
  col+=vec3(1.,.71,.42)*(.45*pow(ds,8.)+.58*pow(ds,190.)+1.5*pow(ds,2600.))*smoothstep(-.075,.03,sun.y);
  return col;
}
`;

export function sky(uniforms) {
  const mesh = new T.Mesh(
    new T.SphereGeometry(1, 32, 20),
    new T.ShaderMaterial({
      uniforms,
      side: T.BackSide,
      depthTest: true,
      depthWrite: false,
      vertexShader: `
      varying vec3 vRay;
      void main(){
        vRay=position;
        gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*position,1.)).xyww;
      }`,
      fragmentShader:
        common +
        `
      varying vec3 vRay;
      void main(){
        vec3 ray=normalize(vRay);
        vec3 color=skyColor(ray);
        vec2 st=ray.xz/(abs(ray.y)+.08)*.051+vec2(.00029*time,.05);
        float n=texture2D(noiseMap,st).r*.72+texture2D(noiseMap,st*3.).r*.28;
        float vapor=smoothstep(.72-.18*cloud,.92-.2*cloud,n)*smoothstep(.0,.1,ray.y);
        vec3 silver=mix(vec3(.19,.26,.34),vec3(1.,.997,.977),day);
        silver*=mix(vec3(1.),vec3(1.,.678,.49),warm*.75);
        color=mix(color,silver,vapor*.66);
        float sunDisc=smoothstep(.999852,.999905,dot(sun,ray))*smoothstep(-.02,.01,ray.y);
        color=mix(color,vec3(1.,.97,.78),sunDisc);
        float stars=fract(sin(dot(floor(ray.xy*840.),vec2(23.531,91.717)))*27583.142);
        color+=smoothstep(.998,.9999,stars)*(1.-day)*smoothstep(.02,.23,ray.y)*.65;
        gl_FragColor=vec4(color,1.);
      }`,
    })
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = -50;
  return mesh;
}
