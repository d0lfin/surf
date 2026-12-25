import * as T from '../../../vendor/three/three.module.min.js';
import { smooth, wrap } from '../../geo.js';
import { BONE_COUNT, skeleton, solve } from './rig.js';

// Skin, hair, rashguard, contrast, shorts, trim, deck. Even and odd
// palettes alternate between the two independent bind meshes.
export const KITS = [
  [0xad613c, 0x261815, 0xea5627, 0x992d21, 0x132d40, 0xffeace, 0xfff5dc],
  [0xbd7352, 0x281a14, 0x117d85, 0x12304d, 0x162734, 0xaceed4, 0xffbe48],
  [0x76402a, 0x1e1614, 0xefd055, 0x153844, 0x142434, 0xfffbe4, 0x62d6c9],
  [0xd89069, 0x583123, 0xeee7d6, 0xc24630, 0x672b27, 0xffaf65, 0xf46d45],
  [0xd18c60, 0x74431e, 0x126884, 0x12283b, 0x124959, 0xffcb57, 0xffe76e],
  [0x884530, 0x21181a, 0xc44330, 0x762534, 0x242442, 0xf7debe, 0xe9f9e3],
  [0x945334, 0x301f19, 0xf7ebd8, 0x103e4c, 0x245d61, 0xf37635, 0xf26340],
  [0xd49b77, 0x644125, 0x21395e, 0x131d34, 0x194358, 0x75dfda, 0xfcebd1],
];

// Variations of the two adult bind meshes. Change the outline of the
// torso and jaw, nose profile and hair volume without moving the joint
// centres, eyelids, soles or grips. Each cut is shared by the whole cast.
const profiles = [
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [-0.066, -0.114, 0.0022, 0.92],
  [0.054, 0.103, -0.002, -0.95],
  [0.055, -0.092, 0.004, 0.58],
  [-0.063, -0.075, 0.003, 0.71],
  [0.082, 0.133, -0.002, -0.54],
  [-0.017, 0.043, 0.001, -0.41],
];

function sculpt(g, id) {
  const [chest, jaw, nose, hair] = profiles[id];
  const copy = new T.BufferGeometry();
  copy.setIndex(g.index);
  for (const key of ['skinIndex', 'skinWeight', 'pigment']) copy.setAttribute(key, g.attributes[key]);
  const p = g.attributes.position.clone();
  const { sin, cos, abs } = Math;
  for (let i = 0; i < p.count; ++i) {
    let x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    if (y < 1.515) {
      const bulk =
        chest * smooth(0.84, 1.27, y) * (1 - smooth(1.37, 1.515, y)) * (1 - smooth(0.16, 0.3, abs(x)));
      x *= 1 + bulk;
      z *= 1 + bulk * 0.72;
    } else {
      x *= 1 + jaw * smooth(1.515, 1.565, y) * (1 - smooth(1.566, 1.628, y));
      z += nose * (1 - smooth(0.004, 0.023, abs(y - 1.601))) * smooth(0.137, 0.162, z);
      if (g.attributes.pigment.getX(i) === 2) {
        if (id % 2) {
          const knot = smooth(0.028, 0.075, -z);
          y += 0.029 * hair * knot;
          z += 0.018 * hair * knot;
          x += 0.013 * hair * knot;
        } else {
          const top = smooth(1.672, 1.75, y);
          const wave = sin(x * 335 + z * 96) * cos(z * 253 - y * 64);
          y += hair * top * (0.021 + 0.006 * wave);
          x += hair * top * 0.014;
          z += hair * top * (0.009 + 0.004 * wave);
        }
      }
    }
    p.setXYZ(i, x, y, z);
  }
  copy.setAttribute('position', p);
  copy.computeVertexNormals();
  copy.boundingSphere = g.boundingSphere;
  return copy;
}

function wardrobe(shapes, id) {
  const shape = shapes[id % 2];
  if (id < 2) return shape.levels;
  const variants = (shape.variants ??= new Map());
  if (!variants.has(id))
    variants.set(
      id,
      shape.levels.map(g => sculpt(g, id))
    );
  return variants.get(id);
}

function geometry(reader) {
  const size = reader.u32(),
    indices = reader.u32();
  const g = new T.BufferGeometry();
  const p = Float32Array.from(reader.take(Int16Array, 3 * size), x => x / 16000);
  g.setAttribute('position', new T.BufferAttribute(p, 3));
  g.setAttribute('skinIndex', new T.BufferAttribute(reader.take(Uint8Array, 4 * size), 4));
  g.setAttribute('skinWeight', new T.BufferAttribute(reader.take(Uint8Array, 4 * size), 4, true));
  g.setAttribute('pigment', new T.BufferAttribute(reader.take(Uint8Array, 4 * size), 4));
  g.setIndex(new T.BufferAttribute(reader.take(Uint16Array, indices), 1));
  g.computeVertexNormals();
  // Covers a prone paddler, an outstretched hand and raised arms.
  g.boundingSphere = new T.Sphere(new T.Vector3(0, 0.6, 0), 2.45);
  return g;
}

export function readPeople(bytes) {
  const view = new DataView(bytes);
  let cursor = 0;
  const reader = {
    take(Type, n) {
      const result = new Type(bytes, cursor, n);
      cursor += Type.BYTES_PER_ELEMENT * n;
      return result;
    },
    u32() {
      const r = view.getUint32(cursor, true);
      cursor += 4;
      return r;
    },
  };
  if (reader.u32() !== 0x32465253) throw new Error('Неизвестная версия 3D-модели');
  const shapes = Array.from({ length: 2 }, () => {
    const bind = Array.from({ length: BONE_COUNT }, () => {
      const matrix = new T.Matrix4();
      for (let i = 0; i < 16; ++i, cursor += 4) matrix.elements[i] = view.getFloat32(cursor, true);
      return matrix;
    });
    return { bind, levels: [geometry(reader), geometry(reader), geometry(reader)] };
  });
  if (cursor !== bytes.byteLength) throw new Error('Повреждён файл 3D-модели');
  return shapes;
}

// Work in the undeformed coordinates so the raglan seams and the boardshort
// print stay on the fabric when the arms, spine and hips turn independently.
const expression = /* glsl */ `
  attribute vec4 pigment;
  uniform vec4 face;
  varying vec4 vPigment;
  varying vec3 vBind;
`;
const animate = /* glsl */ `
  vBind = position;
  vPigment = pigment;
  if(pigment.a>0. && (pigment.x==0. || pigment.x==4.)) {
    float lid = (64.-pigment.a)*(.016/255.);
    transformed.y += face.x*lid;
    transformed.z += face.x*.23*abs(lid);
  } else if(pigment.x==5. || pigment.x==3. || (pigment.x==4. && pigment.y<22.)) {
    transformed.x += face.y;
    transformed.z -= face.x*.0034;
  }
  if(pigment.x==1. && abs(position.x)<.22) {
    float chest = smoothstep(1.05,1.31,position.y)*(1.-smoothstep(1.33,1.47,position.y));
    transformed += vec3(position.x,0.,position.z)*chest*face.z;
  }
  if(pigment.x==0. && position.y>1.52 && position.z>.12) {
    float corner=length(vec2(abs(position.x)-.022,position.y-1.566));
    transformed.y+=face.w*(1.-smoothstep(.004,.023,corner));
    transformed.z-=.46*face.w*(1.-smoothstep(.003,.018,corner));
  }
`;

const finish = /* glsl */ `
uniform vec3 skin, hair, jersey, panel, shorts, trim;
uniform float style, wet;
varying vec3 vBind;
varying vec4 vPigment;
float damp() {
  // The water reaches the ankles and shorts before it reaches the suit.
  return smoothstep(.015,.141,wet)*(1.-smoothstep(-.123,.07,vBind.y-wet*2.08));
}
float line(float d, float width) {
  float aa = max(.0001, fwidth(d)*.54);
  return 1. - smoothstep(width-aa, width+aa, abs(d));
}
vec3 clothes(vec3 p) {
  float h=p.y, side=abs(p.x), edge=vPigment.a/1700.;
  float collar=h+.2*p.z-1.49;
  float raglan=side-(.082+.6*(1.49-h)+.042*smoothstep(1.34,1.51,h));
  raglan=max(raglan,side-.218);
  vec3 c=mix(jersey,panel,smoothstep(-.002,.002,raglan));
  float piping=line(raglan,.002)*.45;
  c=mix(c,panel,smoothstep(-.002,.002,collar));
  c=mix(c,trim,max(piping,line(collar,.0015)*.51));
  float seam=max(line(edge-.012,.0013),line(edge-.016,.0013))*.45;
  if (h<1.035 && side<.235) {
    float stripe = side - .176 + .021*sin(18.*h) - p.z*.14;
    c = mix(shorts,panel,.72*smoothstep(-.003,.003,stripe));
    c = mix(c,trim,.67*line(stripe,.002));
    if (mod(style,4.)>1.5) {
      float d = h + .33*side - .15*p.z;
      c=mix(c,jersey,.79*line(d-.841,.018));
      c=mix(c,trim,.6*line(d-.8,.006));
    }
    c=mix(c,shorts*.62,smoothstep(.988, .993, h));
    seam=max(seam,.66*line(h-.994,.002));
  } else {
    vec2 l=vec2(p.x-.082,h-1.34);
    if(p.z>.065) {
      float mark=max(line(length(l)-.024,.0025)*smoothstep(-.003,.003,l.y+.006),
        max(line(l.y-.005*sin(110.*l.x)+.008,.0028),
        line(l.y-.005*sin(110.*l.x)+.017,.002))*step(abs(l.x),.027));
      c=mix(c,trim,mark);
    }
    if (side>.23) {
      c=mix(c,trim,line(edge-.043,.007));
      c=mix(c,jersey,line(edge-.059,.003));
    }
    if (p.z<-.06 && side<.06) {
      float back=max(line(h-1.39-.3*p.x,.006),line(h-1.413-.3*p.x,.003));
      c=mix(c,trim,back*(1.-smoothstep(.032,.036,side)));
    }
  }
  return mix(c,trim,seam)*(1.-damp()*.21);
}
vec3 pigment() {
  float region=vPigment.x, light=vPigment.y/159.;
  vec3 c=skin;
  if(region<.5) {
    c*=mix(vec3(1.),vec3(1.06,.60,.63),vPigment.b/255.);
    c*=1.-.065*damp();
    if(vBind.y>1.51 && vBind.y<1.681 && vBind.z>.065) {
      vec2 f=vec2(abs(vBind.x),vBind.y-1.567);
      float detail=1.-smoothstep(.0008,.0038,max(fwidth(f.x),fwidth(f.y)));
      float grain=fract(52.982*fract(dot(floor(vBind.xy*557.),vec2(.06711,.00584))));
      float cheek=smoothstep(.011,.024,f.y)*(1.-smoothstep(.039,.058,f.y));
      c*=1.-detail*cheek*.13*smoothstep(.88,.97,grain);
      if(style==4. || style==6.) {
        float sideburn=smoothstep(.054,.072,f.x);
        float jaw=.007-.009*sin(73.*f.x)+.041*sideburn;
        float stubble=(1.-smoothstep(jaw-.007,jaw+.004,f.y))*smoothstep(.076,.097,vBind.z);
        stubble*=smoothstep(.011,.019,abs(f.y)+.41*f.x);
        stubble+=.51*(1.-smoothstep(.002,.007,abs(f.y-.01+.094*f.x)))*(1.-smoothstep(.016,.023,f.x));
        c=mix(c,hair,stubble*(style==6. ? .49 : .29)*(1.+detail*.53*(grain-.5)));
      }
    }
  } else if(region<1.5) {
    c=clothes(vBind);
  } else if(region<2.5) {
    vec3 h=vBind-vec3(0.,1.645,.048);
    float streak=atan(h.x,h.z)*147.+h.y*504.;
    c=hair*(1.-.22*damp()+.145*sin(streak)*(1.-smoothstep(.6,2.,fwidth(streak))));
  } else if(region<3.5) {
    c=vec3(.75,.72,.65);
  } else if(region<4.5) {
    c=hair*.5;
  } else {
    c=vec3(.081,.044,.019);
  }
  return light*c;
}`;

function suit(kit, variant) {
  const material = new T.MeshStandardMaterial({ roughness: 0.63, side: T.DoubleSide });
  const wet = { value: 0 },
    face = { value: new T.Vector4() };
  material.onBeforeCompile = shader => {
    ['skin', 'hair', 'jersey', 'panel', 'shorts', 'trim'].forEach((name, i) => {
      shader.uniforms[name] = { value: new T.Color(kit[i]) };
    });
    shader.uniforms.style = { value: variant % KITS.length };
    shader.uniforms.wet = wet;
    shader.uniforms.face = face;
    shader.vertexShader =
      expression +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + animate);
    shader.fragmentShader =
      finish +
      '\n' +
      shader.fragmentShader
        .replace('#include <color_fragment>', 'diffuseColor.rgb *= pigment();')
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\n roughnessFactor -= damp() * (.17 + .065 * step(1.5, vPigment.x));'
        );
  };
  return { material, wet, face };
}

export function person(shapes, variant) {
  const { bind } = shapes[variant % 2];
  const levels = wardrobe(shapes, variant % KITS.length);
  const bones = Array.from({ length: BONE_COUNT }, () => new T.Bone());
  const { material, wet, face } = suit(KITS[variant % KITS.length], variant);
  const mesh = new T.SkinnedMesh(levels[2], material);
  mesh.bindMode = T.DetachedBindMode;
  mesh.bind(new T.Skeleton(bones, bind), new T.Matrix4());
  mesh.boundingSphere = mesh.geometry.boundingSphere;
  const joints = skeleton(bind);
  function pose(targets, lod = 0, water = 0, time = 0, impact = -1) {
    mesh.geometry = levels[lod];
    wet.value = water;
    if (!lod) {
      const t = time + variant * 2.345;
      const phase = wrap(t + 0.57 * Math.sin(t * 0.73), 4.89);
      const blink = smooth(1.74, 1.808, phase) * (1 - smooth(1.824, 1.944, phase));
      const shut = smooth(-0.214, -0.054, impact) * (1 - smooth(0.422, 0.793, impact));
      const gaze = 0.00135 * Math.tanh(5 * Math.sin(t * 1.72)) + 0.00045 * Math.sin(t * 3.2);
      const smile = (0.0023 + 0.0013 * Math.sin(0.82 * t)) * (1 - 0.82 * water);
      face.value.set(Math.max(0.174 + 0.142 * water, blink, shut), gaze, 0.019 * Math.sin(t * 2.73), smile);
    } else face.value.set(0, 0, 0, 0);
    solve(joints, targets, bones);
  }
  return { mesh, pose, joints };
}
