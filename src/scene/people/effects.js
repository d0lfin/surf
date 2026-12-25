import * as T from '../../../vendor/three/three.module.min.js';
import { randomSeed, uniform } from '../common.js';
import { clamp, smooth } from '../../geo.js';
import { point as v, BASE, offset } from './rig.js';
import { stepBehind, sandLevel } from './coast.js';

const rng = randomSeed(9317);
const spray = new T.BufferGeometry();
const count = 326;
spray.setAttribute('position', new T.BufferAttribute(Float32Array.from({ length: count * 3 }, rng), 3));
spray.setAttribute('noise', new T.BufferAttribute(Float32Array.from({ length: count * 2 }, rng), 2));

// One small batch for both walkers and the surfer crossing the waterline.
// The sole is narrower on the arch. The pressure mark fades at the swash.
export function sandPrints(parent, terrain, u) {
  const steps = 16,
    capacity = 3 * steps;
  const geo = new T.BufferGeometry();
  const buffer = () => new T.BufferAttribute(new Float32Array(12 * capacity), 3).setUsage(T.DynamicDrawUsage);
  const position = buffer(),
    sole = buffer(),
    indices = [];
  for (let i = 0; i < capacity * 4; i += 4) indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  geo.setAttribute('position', position);
  geo.setAttribute('sole', sole);
  geo.setIndex(indices);
  const mesh = new T.Mesh(
    geo,
    new T.ShaderMaterial({
      uniforms: { day: u.day },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
      attribute vec3 sole;
      varying vec3 mark;
      void main(){
        mark=sole;
        gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
      }`,
      fragmentShader: /* glsl */ `
      varying vec3 mark;
      uniform float day;
      void main(){
        vec2 p=mark.xy;
        float heel=length((p-vec2(.004,.006))*vec2(1.,.79))-.034;
        float ball=length((p-vec2(.0,.121))*vec2(1.,1.16))-.049;
        float arch=length((p-vec2(.018,.064))*vec2(1.,.34))-.022;
        float d=min(min(heel,ball),arch);
        for(int i=0;i<5;++i){
          float k=float(i);
          vec2 toe=vec2(-.034+.023*k-.00088*k*k,.183-.0022*k*k);
          d=min(d,length((p-toe)*vec2(1.,.78))-.0137+.00175*k);
        }
        float aa=max(.0035,fwidth(d)*.69);
        float weight=1.-smoothstep(-aa,aa+.004,d);
        float edge=1.-smoothstep(.0,.009+aa,abs(d-.005));
        gl_FragColor=vec4(mix(vec3(1.,.91,.73),vec3(.32,.213,.126),weight)*day,
          (.195*weight+.073*edge)*mark.z);
      }`,
    })
  );
  mesh.frustumCulled = false;
  parent.add(mesh);
  let length = 0;
  const corners = [
    [-0.067, -0.058],
    [-0.067, 0.222],
    [0.067, 0.222],
    [0.067, -0.058],
  ];
  function reset() {
    length = 0;
    mesh.visible = false;
  }
  function add(track) {
    for (let i = 0; i < steps; ++i) {
      const { x, z, yaw, side, age } = stepBehind(track, i);
      const fade =
        smooth(0, 0.26, age) * (1 - smooth(5.2, 8, age)) * smooth(0.08, 1.31, -terrain.distance(x, z));
      if (!fade) continue;
      const c = Math.cos(yaw),
        s = Math.sin(yaw);
      for (const [a, b] of corners) {
        const X = x + c * a + s * b,
          Z = z - s * a + c * b;
        position.setXYZ(length, X, sandLevel(terrain, X, Z) + 0.005, Z);
        sole.setXYZ(length++, a * side, b, fade);
      }
    }
    mesh.visible = length > 0;
    geo.setDrawRange(0, (length / 4) * 6);
    position.needsUpdate = sole.needsUpdate = true;
  }
  return { reset, add };
}

// Ballistic droplets. Evaluate from the playback clock instead of integrating
// per frame, so pause, replay and low frame rates give identical splashes.
export function droplets(parent, u) {
  const values = {
    time: u.time,
    px: u.px,
    day: u.day,
    warm: u.warm,
    left: uniform(v()),
    right: uniform(v()),
    impact: uniform(v()),
    power: uniform(0),
    elapsed: uniform(-1),
    surface: uniform(0),
    bank: uniform(0),
    tumble: uniform(0),
  };
  const shader = new T.ShaderMaterial({
    uniforms: values,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float time, power, elapsed, surface, bank, px, tumble;
      uniform vec3 left, right, impact;
      attribute vec2 noise;
      varying float opacity;
      void main(){
        float a=position.x, b=position.y, c=position.z;
        float age, diameter, speed;
        vec3 p;
        opacity=.78;
        if(elapsed>=0.) {
          // A side impact throws a broad fan along the torso. Feet first
          // makes two narrow, taller jets before the hips displace water.
          float side=sign(impact.x);
          age=elapsed-(.19-.076*tumble)*a;
          float angle=6.283185*b+.068*sin(43.98*b);
          float r=.057+noise.x*.114+age*(.57+noise.y*1.93);
          float span=mix(.128*sign(a-.5),.58*(a-.5),tumble);
          p=impact+vec3(span+side*(.83*age+r*cos(angle)),0.,r*sin(angle)*.81-.44*age);
          speed=(1.74+c*c*3.08)*(1.-.17*tumble+.16*cos(angle));
          diameter=.013+noise.x*noise.x*(.061+.018*tumble);
          opacity*=step(0.,age)*(1.-smoothstep(.41,.94,age));
        } else if(power>.01){
          age=fract(time*(1.9+.43*b)+a)*.585;
          float side=sign(c-.5);
          float drift=side*(.33+noise.y*1.9)-bank*2.35;
          p=vec3(.185*side+age*drift,0.,-.518-age*(2.5+3.46*b)-.34*noise.x);
          speed=(.87+power*2.37*noise.y)*(.74+noise.x*.34);
          diameter=.013+.035*c*c;
          opacity*=(1.-smoothstep(.26,.55,age))*power;
        } else {
          age=fract(time*3.34+a)*.335;
          vec3 at=c<.5?left:right;
          p=vec3(at.x+(noise.x-.5)*(.09+age*1.34),surface,at.z+age*(noise.y-1.6));
          speed=.51+1.29*b;
          diameter=.011+.022*noise.y;
          opacity*=(1.-smoothstep(.01,.227,abs(at.y-surface)))*(1.-smoothstep(.17,.335,age));
        }
        p.y+=age*(speed-4.905*age);
        vec4 mv=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*mv;
        gl_PointSize=clamp(px*diameter/max(.02,-mv.z),1.,21.);
      }`,
    fragmentShader: /* glsl */ `
      varying float opacity;
      uniform float day,warm;
      void main(){
        float a=opacity*(1.-smoothstep(.21,.5,length(gl_PointCoord-.5)));
        if(a<.018) discard;
        gl_FragColor=vec4(mix(vec3(.84,.966,1.),vec3(1.,.817,.66),warm)*(.64+.36*day),a);
      }`,
  });
  const points = new T.Points(spray, shader);
  points.frustumCulled = false;
  parent.add(points);
  return function emit(motion, joints, near) {
    const burst = motion.splash >= 0 && motion.splash < 1;
    points.visible = near && !!(burst || motion.spray || motion.paddling || motion.wade);
    if (!points.visible) return;
    values.power.value = motion.spray ?? 0;
    values.elapsed.value = burst ? motion.splash : -1;
    values.bank.value = motion.turn ?? 0;
    if (burst) {
      values.impact.value.copy(motion.hit);
      values.tumble.value = Number(motion.tumble);
    }
    values.surface.value = motion.water ?? 0;
    const limb = motion.wade ? 9 : 4;
    values.left.value.copy(joints[BASE[0] + limb].at);
    values.right.value.copy(joints[BASE[1] + limb].at);
  };
}

// A soft directional contact shadow, projected onto the actual triangulated
// sand. Reuse the ground grid so it cannot float over a sloped beach.
export function shadow(parent, u) {
  const joints = Array.from({ length: 16 }, () => new T.Vector2());
  const geometry = new T.PlaneGeometry(1, 1, 4, 4);
  const bounds = new T.Vector4();
  const values = {
    contact: uniform(joints),
    alpha: uniform(1),
    hasBoard: uniform(0),
    bounds: uniform(bounds),
  };
  const shader = new T.ShaderMaterial({
    uniforms: values,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 p;
      void main(){
        p = position.xz;
        // Use the sand's world-space projection. Combining model and view
        // first changes depth rounding enough to hide a whole triangle
        // during a close tracking shot kilometres from the map origin.
        vec4 world=modelMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*viewMatrix*world;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 p;
      uniform vec2 contact[16];
      uniform float alpha, hasBoard;
      uniform vec4 bounds;
      float segment(vec2 a,vec2 b,float radius,float blur){
        vec2 d=b-a;
        float k=clamp(dot(p-a,d)/max(.0001,dot(d,d)),0.,1.);
        return 1.-smoothstep(radius-blur,radius+blur,length(p-a-k*d));
      }
      void main(){
        if(any(lessThan(p,bounds.xy)) || any(greaterThan(p,bounds.zw))) discard;
        float s=max(segment(contact[0],contact[1],.154,.071),segment(contact[2],contact[2],.109,.064));
        for(int i=3;i<13;i+=5){
          s=max(s,segment(contact[1],contact[i],.069,.058));
          s=max(s,segment(contact[i],contact[i+1],.048,.052));
          s=max(s,segment(contact[0],contact[i+2],.092,.047));
          s=max(s,segment(contact[i+2],contact[i+3],.056,.027));
          s=max(s,segment(contact[i+3],contact[i+4],.053,.023));
        }
        s=max(s,hasBoard*segment(contact[13],contact[14],.182,.063));
        if(s<.01) discard;
        gl_FragColor=vec4(.092,.126,.163,.42*alpha*s);
      }`,
  });
  const mesh = new T.Mesh(geometry, shader);
  mesh.geometry.boundingSphere = new T.Sphere(new T.Vector3(), 5.3);
  parent.add(mesh);
  const localSun = v();
  const reverse = new T.Quaternion();
  function update(bones, board, terrain) {
    const { x, y, z } = parent.position;
    reverse.copy(parent.quaternion).invert();
    localSun.copy(u.sun.value).applyQuaternion(reverse);
    bounds.set(Infinity, Infinity, -Infinity, -Infinity);
    function project(index, point) {
      const stretch = point.y / Math.max(0.39, localSun.y);
      const p = joints[index].set(point.x - localSun.x * stretch, point.z - localSun.z * stretch);
      bounds.x = Math.min(bounds.x, p.x - 0.25);
      bounds.y = Math.min(bounds.y, p.y - 0.25);
      bounds.z = Math.max(bounds.z, p.x + 0.25);
      bounds.w = Math.max(bounds.w, p.y + 0.25);
    }
    const selected = [0, 2, 4, 7, 9, 13, 14, 15, 18, 20, 24, 25, 26];
    selected.forEach((b, i) => project(i, bones[b].at));
    values.hasBoard.value = +board.visible;
    if (board.visible) {
      project(13, offset(board.position, board.quaternion, 0, 0, -0.746));
      project(14, offset(board.position, board.quaternion, 0, 0, 0.732));
    }
    values.alpha.value = clamp(u.day.value) * (1 - 0.67 * u.cloud.value);
    const size = 2;
    const attr = geometry.attributes.position;
    for (let i = 0; i < 25; ++i) {
      const X = (Math.round(x / size) + (i % 5) - 2) * size;
      const Z = (Math.round(z / size) + Math.floor(i / 5) - 2) * size;
      const p = v(X - x, terrain.height(X, Z) - y + 0.009, Z - z).applyQuaternion(reverse);
      attr.setXYZ(i, p.x, p.y, p.z);
    }
    attr.needsUpdate = true;
  }
  return { mesh, update };
}
