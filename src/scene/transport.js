import * as T from '../../vendor/three/three.module.min.js';
import { common, randomSeed } from './common.js';
import { sunGL } from './light.js';
import { prefab } from './prefabs.js';
import { wrap } from '../geo.js';

// The A2 highway and the Coastal Line are traced separately from OSM.
// Centrelines share the ground elevation used by the vehicles.
export function transport(data, uniforms, solid) {
  const infrastructure = new T.Group(),
    traffic = new T.Group();
  const { road, track, height } = data;
  const surfacing = new T.ShaderMaterial({
    uniforms,
    side: T.DoubleSide,
    vertexShader: `
      varying vec3 vWorld;
      varying vec2 st;
      void main(){
        st=uv;vWorld=position;
        gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
      }`,
    fragmentShader:
      common +
      sunGL +
      `
      varying vec3 vWorld;
      varying vec2 st;
      void main(){
        float x=vWorld.x, edge=abs(st.x);
        vec3 base=vec3(.409,.42,.467);
        float aa=clamp(fwidth(st.x),.021,.39);
        float outer=1.-smoothstep(.055,.055+aa,abs(edge-3.59));
        float marking=1.-smoothstep(.063,.063+aa,edge);
        float line=marking*step(.5,fract(x*.151+.086));
        base=mix(base,vec3(.99,.961,.74),max(outer,line));
        float crosswalk=step(.51,fract(x*.98))*step(abs(fract(x*.00226+.18)-.5),.0042)*step(edge,3.54);
        base=mix(base,vec3(.988,.976,.93),crosswalk);
        base=mix(base,vec3(.862,.765,.588),smoothstep(3.96,4.03,edge));
        if(st.y>.5){
          base=vec3(.51,.43,.324);
          base=mix(base,vec3(.36,.28,.214),step(.74,fract(x*1.14))*step(edge,1.21));
          base=mix(base,vec3(.225,.216,.224),1.-smoothstep(.079,.14+aa,abs(edge-.84)));
        }
        base*=.98+.051*texture2D(noiseMap,vWorld.xz*.021).a;
        vec3 c=lit(vWorld,vec3(0.,1.,0.),base);
        gl_FragColor=vec4(atm(c,vWorld),1.);
      }`,
  });
  const start = -4580,
    end = 5520;
  for (const [sample, half, rail] of [
    [road, 4.67, 0],
    [track, 1.82, 1],
  ]) {
    for (let x0 = start; x0 < end; x0 += 400) {
      const ps = [],
        uv = [],
        index = [];
      let prev, center;
      for (let x = x0; x <= x0 + 400; x += 2) {
        const z = sample(x),
          slope = (sample(x + 2) - sample(x - 2)) * 0.25;
        if (!Number.isFinite(slope + z) || Math.abs(slope) > 1.8) {
          prev = null;
          continue;
        }
        center = height(x, z) + 0.114;
        const id = ps.length / 3,
          scale = Math.hypot(slope, 1);
        for (const s of [-1, 1]) {
          const Z = z + s * half * scale;
          ps.push(x, Math.max(center, height(x, Z) + 0.088), Z);
          uv.push(s * half, rail);
        }
        if (prev != null && Math.abs(z - prev) < 7) index.push(id - 2, id - 1, id, id, id - 1, id + 1);
        prev = z;
      }
      if (!ps.length) continue;
      const shape = new T.BufferGeometry();
      shape.setAttribute('position', new T.Float32BufferAttribute(ps, 3));
      shape.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
      shape.setIndex(index);
      const ribbon = new T.Mesh(shape, surfacing);
      ribbon.renderOrder = -5;
      infrastructure.add(ribbon);
    }
  }
  const rand = randomSeed(388);
  const vehicles = [];
  // Left-hand traffic. Keep lane spacing constant on each side so the
  // models do not overtake one another on narrow sections.
  for (let i = 0; i < 164; i++) {
    const isBus = i % 8 === 0 || i % 19 === 1;
    const dir = i % 2 ? -1 : 1;
    const body = new T.Mesh(prefab(isBus ? 'bus' : 'tuk', isBus ? 0 : i % 5), solid);
    const x0 = -2904 + i * 62 + rand() * 55;
    traffic.add(body);
    vehicles.push({ body, x0, dir, isBus });
  }
  for (const from of [-3030, -1130, 3180])
    for (let n = 0; n < 6; n++) {
      const body = new T.Mesh(prefab('train'), solid);
      traffic.add(body);
      vehicles.push({ body, x0: from + n * 15.3, dir: 1, rail: true });
    }
  // Tight dashes and highlights remain visible even without a shadow map.
  function update(v, t) {
    traffic.visible = v.range < 1550;
    infrastructure.visible = v.range < 4800;
    if (!traffic.visible) return;
    for (const { body, x0, dir, isBus, rail } of vehicles) {
      const offset = rail ? 0 : -dir * 1.91;
      const x = start + wrap(x0 - start + t * (rail ? 14 : dir === 1 ? 8.42 : -7.9), end - start);
      if (Math.abs(x - v.x) > Math.min(1350, 390 + v.range * 1.84)) {
        body.visible = false;
        continue;
      }
      const path = rail ? track : road;
      const z = path(x),
        length = rail ? 7.51 : isBus ? 4.7 : 1.41;
      const za = path(x - length),
        zb = path(x + length);
      const slope = (zb - za) / (2 * length);
      body.visible = Number.isFinite(slope + z) && Math.abs(slope) < 1.86;
      if (!body.visible) continue;
      const angle = Math.atan(slope);
      const lift = (height(x + length, zb) - height(x - length, za)) / (2 * length);
      body.rotation.set(0, -angle + (dir < 0 ? Math.PI : 0), dir * Math.atan(lift), 'YZX');
      body.position.set(x - offset * Math.sin(angle), height(x, z) + 0.136, z + offset * Math.cos(angle));
    }
  }
  return { infrastructure, traffic, update };
}
