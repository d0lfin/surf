import * as T from '../../../vendor/three/three.module.min.js';
import { mix, smooth } from '../../geo.js';
import { BASE, point as v, offset } from './rig.js';
import { KITS } from './model.js';

const { sin, cos, PI, abs } = Math;
const TAU = 2 * PI;
const plug = v(0, 0.044, -0.861);
const cordColor = new T.MeshStandardMaterial({ color: 0x22262a, roughness: 0.48 });
const cuff = new T.CylinderGeometry(0.047, 0.045, 0.048, 12);

// A 6'5" squash-tail, with a tucked rail, thinner nose and three foiled fins.
// X runs from rail to rail. All distances on the deck are in metres.
function blank(detailed) {
  const pos = [],
    indices = [],
    uv = [];
  function loft(n, sides, vertex) {
    const start = pos.length / 3;
    for (let i = 0; i <= n; ++i) {
      for (let j = 0; j < sides; ++j) {
        const [x, y, z, s, t] = vertex(i / n, (j * TAU) / sides);
        pos.push(x, y, z);
        uv.push(s, t);
        if (!i) continue;
        const k = start + i * sides + j,
          l = start + i * sides + ((j + 1) % sides);
        indices.push(k - sides, l - sides, k, k, l - sides, l);
      }
    }
  }
  loft(detailed ? 64 : 21, detailed ? 24 : 10, (u, a) => {
    const z = (u - 0.5) * 1.96;
    const r = z / 0.98;
    const cap = Math.sqrt(Math.min(1, u * 120));
    const width =
      0.253 * cap * Math.sqrt(Math.max(0, 1 - r * r * (r < 0 ? 0.84 : 1))) * (1 - 0.11 * r - 0.12 * r ** 4);
    const rocker = (r > 0 ? 0.108 : 0.036) * r ** 4;
    const x = Math.sign(cos(a)) * abs(cos(a)) ** 0.81;
    const height = Math.sign(sin(a)) * abs(sin(a)) ** 0.52;
    const pad =
      0.006 * smooth(-0.296, -0.37, z) * smooth(-0.864, -0.791, z) * smooth(0.175, 0.122, abs(x * width));
    const depth = (0.036 - 0.027 * r ** 4) * (height < 0 ? 0.86 : 1) + (height > 0 ? pad : 0);
    return [width * x, rocker + height * depth * cap * smooth(1, 0.977, u), z, x, height];
  });
  for (const s of [0, -1, 1]) {
    loft(detailed ? 9 : 4, detailed ? 10 : 5, (u, a) => {
      const chord = 0.074 * (1 - u ** 1.5);
      return [
        s * (0.109 + u * 0.016) + sin(a) * 0.009 * (1 - u),
        -0.011 - 0.122 * u,
        (s ? -0.62 : -0.804) - 0.083 * u * u + cos(a) * chord,
        0,
        -2,
      ];
    });
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
const boards = [blank(true), blank(false)];

function resin(kit, contacts) {
  const mat = new T.MeshStandardMaterial({ color: kit[6], roughness: 0.32, side: T.DoubleSide });
  mat.onBeforeCompile = shader => {
    shader.uniforms.contacts = { value: contacts };
    shader.uniforms.band = { value: new T.Color(kit[2]) };
    shader.uniforms.rail = { value: new T.Color(kit[4]) };
    shader.vertexShader =
      'varying vec3 vBoard;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n vBoard = vec3(position.x,uv.y,position.z);'
      );
    shader.fragmentShader =
      /* glsl */ `
      varying vec3 vBoard;
      uniform vec3 band,rail,contacts[10];
      float occlusion(vec3 a,vec3 b,float width){
        vec2 axis=b.xz-a.xz;
        float k=clamp(dot(vBoard.xz-a.xz,axis)/max(.0001,dot(axis,axis)),0.,1.);
        vec3 p=mix(a,b,k);
        float h=abs(p.y-.04);
        float distance=length(vBoard.xz-p.xz);
        return (1.-smoothstep(width*.49,width*1.52+.48*h,distance))*(1.-smoothstep(.0,.21,h));
      }
    ` +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        /* glsl */ `
      float x=vBoard.x, z=vBoard.z, a=abs(x), edge=abs(vBoard.y);
      vec3 paint = diffuseColor.rgb;
      float w=max(.001, fwidth(z));
      float stripe=abs(z-.31*x-.467);
      paint=mix(paint,band,1.-smoothstep(.049-w,.049+w,stripe));
      paint=mix(paint,rail,1.-smoothstep(.014-w,.014+w,abs(z-.31*x-.554)));
      paint=mix(paint,rail,1.-smoothstep(.007-w,.007+w,abs(z-.31*x-.598)));
      paint=mix(paint,rail,.78*(1.-smoothstep(.28,.49,edge)));
      paint*=.86+.14*smoothstep(.002,.006,a);
      // Three-piece diamond traction pad with a raised kick and a leash plug.
      if(vBoard.y>0. && z<-.326 && z>-.83) {
        float pad=1.-smoothstep(.158,.165,a+.59*pow(z+.451,2.));
        float slot=smoothstep(.002,.005,abs(a-.044-.074*(z+.786)));
        float ridges=sin((x+z)*414.)*sin((x-z)*414.);
        vec3 rubber=vec3(.022,.037,.046)*(1.1+.45*ridges*(1.-smoothstep(.001,.006,w)));
        paint=mix(paint,mix(rubber,band,1.-smoothstep(.004,.009,abs(z+.768))),pad*slot);
      }
      if(vBoard.y>0. && length(vec2(x,z+.86))<.021) paint=rail;
      if (vBoard.y>0.) {
        float shade = occlusion(contacts[8],contacts[9],.155);
        for(int i=0;i<8;i+=4) {
          shade=max(shade,occlusion(contacts[i],contacts[i+1],.067));
          shade=max(shade,occlusion(contacts[i+2],contacts[i+3],.056));
        }
        paint*=1.-.56*shade;
      }
      diffuseColor.rgb = vBoard.y < -1.5 ? rail : paint;
    `
      );
  };
  return mat;
}

export function board(variant) {
  const contacts = Array.from({ length: 10 }, () => v(0, 4, 0));
  const mesh = new T.Mesh(boards[0], resin(KITS[variant % KITS.length], contacts));
  const inverse = new T.Quaternion();
  function set(position, orientation, lod, joints) {
    mesh.visible = !!position;
    if (!mesh.visible) return;
    mesh.geometry = boards[Number(lod > 0)];
    mesh.position.copy(position);
    mesh.quaternion.copy(orientation);
    if (lod === 2) {
      for (const p of contacts) p.y = 4;
      return;
    }
    inverse.copy(orientation).invert();
    function project(index, bone, x, y, z) {
      const joint = joints[bone];
      contacts[index]
        .set(x, y, z)
        .applyQuaternion(joint.q)
        .add(joint.at)
        .sub(position)
        .applyQuaternion(inverse);
    }
    for (let i = 0; i < 2; ++i) {
      const b = BASE[i];
      project(i * 4, b + 9, 0, -0.071, -0.034);
      project(i * 4 + 1, b + 9, 0, -0.064, 0.156);
      project(i * 4 + 2, b + 4, i ? 0.021 : -0.021, -0.021, 0);
      project(i * 4 + 3, b + 5, i ? 0.021 : -0.021, -0.046, 0);
    }
    project(8, 0, 0, -0.067, 0.105);
    project(9, 2, 0, 0.027, 0.123);
  }
  return { mesh, set };
}

const rings = 29,
  sides = 5;
function cable() {
  const path = new T.BufferGeometry();
  const pos = new T.BufferAttribute(new Float32Array(rings * sides * 3), 3);
  const normal = new T.BufferAttribute(new Float32Array(rings * sides * 3), 3);
  path.setAttribute('position', pos.setUsage(T.DynamicDrawUsage));
  path.setAttribute('normal', normal.setUsage(T.DynamicDrawUsage));
  const indices = [];
  for (let ring = 0; ring < rings - 1; ++ring) {
    for (let j = 0; j < sides; ++j) {
      const i = ring * sides + j,
        k = ring * sides + ((j + 1) % sides);
      indices.push(i, k, i + sides, i + sides, k, k + sides);
    }
  }
  path.setIndex(indices);
  const mesh = new T.Mesh(path, cordColor);
  mesh.frustumCulled = false;
  const tangent = v(),
    x = v(),
    y = v(),
    out = v(),
    p = v();
  function update(samples) {
    x.set(1, 0, 0);
    for (let i = 0; i < rings; ++i) {
      tangent.subVectors(samples[Math.min(i + 1, rings - 1)], samples[Math.max(0, i - 1)]).normalize();
      if (Math.abs(tangent.dot(x)) > 0.999) x.set(0, 1, 0);
      y.crossVectors(tangent, x).normalize();
      x.crossVectors(y, tangent);
      for (let j = 0; j < sides; ++j) {
        const a = (TAU * j) / sides;
        out.copy(x).multiplyScalar(cos(a)).addScaledVector(y, sin(a));
        p.copy(samples[i]).addScaledVector(out, i < 2 || i > rings - 3 ? 0.007 : 0.0041);
        pos.setXYZ(i * sides + j, p.x, p.y, p.z);
        normal.setXYZ(i * sides + j, out.x, out.y, out.z);
      }
    }
    pos.needsUpdate = normal.needsUpdate = true;
  }
  return { mesh, update };
}

export function leash(parent) {
  const strap = new T.Mesh(cuff, cordColor);
  const line = cable();
  const path = Array.from({ length: rings }, () => v());
  const tail = rings - 3;
  const anchor = path[rings - 1],
    outlet = path[tail];
  const inverse = new T.Quaternion(),
    local = v();
  parent.add(strap, line.mesh);
  function update(joints, board, lead, t, motion) {
    const b = BASE[lead === 1 ? 1 : 0];
    const ankle = joints[b + 9],
      shin = joints[b + 8];
    strap.position.lerpVectors(ankle.at, shin.at, 0.107);
    strap.quaternion.copy(shin.q);
    const start = path[0]
      .set(-0.042 * lead, 0.009, -0.012)
      .applyQuaternion(shin.q)
      .add(strap.position);
    anchor.copy(plug).applyQuaternion(board.quaternion).add(board.position);

    // The short rail saver passes OVER the tail, even when the ankle is
    // underwater or the deck is vertical. It slews outward under tension.
    inverse.copy(board.quaternion).invert();
    local.subVectors(start, board.position).applyQuaternion(inverse);
    const side = Math.tanh(2.7 * local.x) * smooth(0.18, 0.79, Math.abs(local.x));
    outlet
      .set(0.221 * side, 0.063, -1.035 + 0.082 * side * side)
      .applyQuaternion(board.quaternion)
      .add(board.position);
    path[tail + 1].lerpVectors(outlet, anchor, 0.5);
    const free = 1.98 - outlet.distanceTo(anchor);
    const span2 = start.distanceToSquared(outlet);
    const slack2 = Math.max(0, free * free - span2);
    const wade =
      motion.water === undefined
        ? Number(!motion.land)
        : Math.max(smooth(0.028, 0.37, motion.water), smooth(0.31, 0.77, motion.progress));
    const sand = motion.floor && (motion.progress ?? 0) < 0.58;
    let bow = 0.426 * Math.sqrt(slack2);
    // Fit the arc to the available cord. Analytic anchors allow a seek or
    // reverse step without simulating the previous frames. The flexible part
    // rises off the sand gradually with depth, then streams behind the tail.
    for (let pass = 0; pass < 3; ++pass) {
      let length = 0;
      for (let j = 1; j < tail; ++j) {
        const u = j / tail,
          arch = sin(u * PI),
          loop = sin(u * TAU);
        const p = path[j].lerpVectors(start, outlet, u);
        const landSide = -lead * (0.233 + 0.091 * sin(t * 4.8)) * arch;
        const waterSide = -lead * (0.19 * arch + 0.195 * loop) + 0.114 * arch * sin(t * 2.7 + u * 5);
        p.x += bow * mix(landSide, waterSide, wade);
        p.z -= bow * arch;
        local.subVectors(p, board.position).applyQuaternion(inverse);
        const drape = smooth(-0.967, -1.24, local.z);
        p.y -= bow * arch * mix(0.73, 0.233 * drape, wade);
        if (sand) p.y = Math.max(p.y, motion.floor(p.x, p.z) + 0.011);
        length += p.distanceTo(path[j - 1]);
      }
      length += outlet.distanceTo(path[tail - 1]);
      if (!slack2) break;
      bow *= Math.min(1.37, Math.sqrt(slack2 / Math.max(0.00001, length * length - span2)));
    }
    line.update(path);
  }
  return {
    update,
    show(on) {
      strap.visible = line.mesh.visible = on;
    },
  };
}
