import * as T from '../../vendor/three/three.module.min.js';
import { common, randomSeed } from './common.js';
import { sunGL } from './light.js';
import { prefab } from './prefabs.js';
import { wrap } from '../geo.js';

// Decks clear both the lagoon and the small outlets at Goviyapana and
// Midigama. The moving vehicles must sample the same grade as the ribbon.
export function deckHeight(terrain, x, z) {
  return Math.max(2.51, terrain.height(x, z)) + 0.114;
}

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
      attribute float offset;
      varying vec3 st;
      void main(){
        st=vec3(uv,offset);vWorld=position;
        gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
      }`,
    fragmentShader:
      common +
      sunGL +
      `
      varying vec3 vWorld;
      varying vec3 st;
      void main(){
        float x=vWorld.x, edge=abs(st.x);
        vec3 base=vec3(.358,.36,.359);
        float aa=clamp(fwidth(st.x),.021,.39);
        float divided=smoothstep(.35,2.7,st.z);
        float verge=mix(3.59,st.z+3.03,divided);
        float outer=1.-smoothstep(.055,.055+aa,abs(edge-verge));
        // The north edge opens at the triangular Midigama junction.
        if(st.x<0.) outer*=smoothstep(6.7,7.15,abs(x-3332.));
        float marking=1.-smoothstep(.063,.063+aa,abs(edge-st.z*divided));
        float line=marking*step(.5,fract(x*.151+.086));
        base=mix(base,vec3(.99,.961,.74),max(outer,line));
        float island=divided*(1.-smoothstep(max(.06,st.z-3.43),max(.17,st.z-3.24),edge));
        base=mix(base,mix(vec3(.746,.69,.575),vec3(.29,.344,.191),step(edge,st.z-3.59)),island);
        // Surveyed highway=crossing positions along the A2.
        float nearest=min(min(abs(x+2886.),abs(x+70.)),min(abs(x-1100.),abs(x-3299.)));
        float crosswalk=step(.49,fract(st.x*1.25))*step(nearest,1.67)*step(edge,verge-.11)*(1.-island);
        base=mix(base,vec3(.988,.976,.93),crosswalk);
        base=mix(base,vec3(.63,.565,.452),smoothstep(verge+.36,verge+.55,edge));
        if(st.y>.5){
          base=vec3(.51,.43,.324);
          base=mix(base,vec3(.36,.28,.214),step(.74,fract(x*1.14))*step(edge,1.21));
          base=mix(base,vec3(.225,.216,.224),1.-smoothstep(.079,.14+aa,abs(edge-.84)));
        }
        base*=.9+.105*texture2D(noiseMap,vWorld.xz*.021).a+.095*texture2D(noiseMap,vWorld.xz*.18).r;
        vec3 c=lit(vWorld,vec3(0.,1.,0.),base);
        gl_FragColor=vec4(atm(c,vWorld),1.);
      }`,
  });
  const start = -4580,
    end = 5520;
  const spans = [];
  function member(x, y, z, length, h, width, angle, paint) {
    spans.push({ x, y, z, length, h, width, angle, paint });
  }
  for (const [sample, minWidth, rail] of [
    [road, 4.67, 0],
    [track, 1.82, 1],
  ]) {
    for (let x0 = start; x0 < end; x0 += 400) {
      const ps = [],
        uv = [],
        offsets = [],
        index = [];
      let prev, center;
      for (let x = x0; x <= x0 + 400; x += 2) {
        const z = sample(x),
          slope = (sample(x + 2) - sample(x - 2)) * 0.25;
        if (!Number.isFinite(slope + z) || Math.abs(slope) > 1.8) {
          prev = null;
          continue;
        }
        center = deckHeight(data, x, z);
        const id = ps.length / 3,
          scale = Math.hypot(slope, 1);
        const offset = rail ? 0 : data.median(x) / scale;
        const half = rail ? minWidth : Math.max(minWidth, offset + 3.88);
        for (const s of [-1, 1]) {
          const Z = z + s * half * scale;
          ps.push(x, Math.max(center, height(x, Z) + 0.088), Z);
          uv.push(s * half, rail);
          offsets.push(offset);
        }
        if (x < x0 + 400 && data.distance(x, z) > -7) {
          const angle = -Math.atan(slope),
            concrete = 0xaaa18b,
            metal = 0x65594f;
          member(x, center - 0.43, z, 2.14 * scale, 0.78, half * 2, angle, rail ? metal : concrete);
          if (x % 14 === 0) {
            member(x, center - 2.14, z, 1.42, 3.16, half * 1.66, angle, 0x897f6c);
          }
          for (const side of [-1, 1]) {
            const Z = z + side * (half - 0.09) * scale;
            member(x, center + 0.49, Z, 0.14, 1.02, 0.16, angle, rail ? metal : concrete);
            for (const y of [0.52, 0.97]) {
              member(x, center + y, Z, 2.03 * scale, 0.122, 0.14, angle, rail ? metal : 0xe2dece);
            }
          }
        }
        if (prev != null && Math.abs(z - prev) < 7) index.push(id - 2, id - 1, id, id, id - 1, id + 1);
        prev = z;
      }
      if (!ps.length) continue;
      const shape = new T.BufferGeometry();
      shape.setAttribute('position', new T.Float32BufferAttribute(ps, 3));
      shape.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
      shape.setAttribute('offset', new T.Float32BufferAttribute(offsets, 1));
      shape.setIndex(index);
      const ribbon = new T.Mesh(shape, surfacing);
      ribbon.renderOrder = -5;
      infrastructure.add(ribbon);
    }
  }
  const box = new T.BoxGeometry();
  box.setAttribute(
    'color',
    new T.Float32BufferAttribute(new Float32Array(box.attributes.position.count * 3).fill(1), 3)
  );
  const bridges = new T.InstancedMesh(box, solid, spans.length);
  const block = new T.Object3D();
  const color = new T.Color();
  spans.forEach(({ x, y, z, length, h, width, angle, paint }, i) => {
    block.position.set(x, y, z);
    block.scale.set(length, h, width);
    block.rotation.y = angle;
    block.updateMatrix();
    bridges.setMatrixAt(i, block.matrix);
    bridges.setColorAt(i, color.setHex(paint, T.LinearSRGBColorSpace));
  });
  infrastructure.add(bridges);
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
      const gap = data.median(x) * Math.cos(angle);
      const offset = rail ? 0 : -dir * Math.max(1.91, gap + (isBus ? 1.36 : -1.32));
      const lift = (deckHeight(data, x + length, zb) - deckHeight(data, x - length, za)) / (2 * length);
      body.rotation.set(0, -angle + (dir < 0 ? Math.PI : 0), dir * Math.atan(lift), 'YZX');
      body.position.set(
        x - offset * Math.sin(angle),
        deckHeight(data, x, z) + 0.022,
        z + offset * Math.cos(angle)
      );
    }
  }
  return { infrastructure, traffic, update };
}
