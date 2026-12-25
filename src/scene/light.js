import * as T from '../../vendor/three/three.module.min.js';
import { coverGL, uniform } from './common.js';
import { clamp } from '../geo.js';

// Static scenery gets a sun-aligned depth map. Reuse it while the camera
// follows an individual wave. The projection is local to the viewed bay.
export function makeSunMap(renderer, u, low) {
  const size = low ? 1024 : 2048;
  const target = new T.WebGLRenderTarget(size, size, {
    depthTexture: new T.DepthTexture(size, size, T.UnsignedIntType),
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
  });
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 960);
  const old = new T.Vector3(1e6, 1e6, 1e6);
  const oldSun = new T.Vector3();
  const mat = new T.MeshBasicMaterial({ side: T.DoubleSide, colorWrite: false });
  scene.overrideMaterial = mat;
  Object.assign(u, {
    sunMatrix: uniform(new T.Matrix4()),
    shadowSampler: uniform(target.depthTexture),
    shadowGain: uniform(0),
    shadowStep: uniform(1 / size),
  });
  function update(group, v, moving) {
    const { x, z, range } = v;
    const gain = clamp(1.7 - range * 0.00172) * clamp((u.sun.value.y + 0.02) * 10);
    u.shadowGain.value = gain;
    if (gain <= 0) return;
    const radius = clamp(range * 0.98, 138, 820);
    const same = oldSun.distanceToSquared(u.sun.value) < 0.00001;
    if (
      same &&
      Math.abs(old.y - radius) < radius * 0.18 &&
      Math.hypot(x - old.x, z - old.z) < radius * 0.28
    )
      return;
    if (moving && same && Math.hypot(x - old.x, z - old.z) < radius * 0.68) return;
    old.set(x, radius, z);
    oldSun.copy(u.sun.value);
    camera.top = camera.right = radius;
    camera.bottom = camera.left = -radius;
    camera.far = radius * 3 + 480;
    camera.position.copy(u.sun.value).multiplyScalar(camera.far * 0.5);
    camera.position.x += x;
    camera.position.z += z;
    camera.lookAt(x, 0, z);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    u.sunMatrix.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const parent = group.parent;
    scene.add(group);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    parent.add(group);
  }
  return { update };
}

export const sunGL = /* glsl */ `
  uniform float shadowGain,shadowStep;
  uniform mat4 sunMatrix;
  uniform highp sampler2D shadowSampler;
  float shadowAt(vec3 pos,float nl) {
    if(shadowGain<=.001)return 1.;
    vec3 loc=(sunMatrix*vec4(pos,1.)).xyz*.5+.5;
    float xz=max(abs(loc.x-.5),abs(loc.y-.5));
    if(xz>.499)return 1.;
    vec2 grid=loc.xy/shadowStep-.5;
    vec2 partial=fract(grid);
    vec2 uv=(floor(grid)+.5)*shadowStep;
    vec2 s=vec2(shadowStep,0.);
    float bias=(.23+.72*(1.-abs(nl)))*shadowStep;
    vec4 depths=vec4(texture2D(shadowSampler,uv).r,texture2D(shadowSampler,uv+s.xy).r,
                     texture2D(shadowSampler,uv+s.yx).r,texture2D(shadowSampler,uv+s.xx).r);
    vec4 pass=step(vec4(loc.z-bias),depths);
    float vis=mix(mix(pass.x,pass.y,partial.x),mix(pass.z,pass.w,partial.x),partial.y);
    return mix(1.,vis,shadowGain*(1.-smoothstep(.41,.498,xz)));
  }

  vec3 lit(vec3 pos,vec3 N,vec3 pigment){
    float facing=dot(N,sun);
    float daylight=shadowAt(pos,facing)*sat(.13+.89*facing);
    vec3 skylight=vec3(.53,.608,.712)+.10*N.y;
    vec3 direct=vec3(.573,.52,.423)*daylight;
    vec3 color=pigment*(skylight+direct);
    if(pigment.g>pigment.r*1.12&&pigment.g>pigment.b*1.1)color+=vec3(.026,.034,.018)*max(0.,N.y);
    color+=vec3(.016,.022,.035)*(1.-daylight);
    return color*sunlight;
  }
`;

export function paintedMaterial(uniforms, defines = {}) {
  return new T.ShaderMaterial({
    uniforms,
    defines,
    side: T.DoubleSide,
    vertexColors: true,
    vertexShader: `
      varying vec3 pigment;
      varying vec3 worldPos;
      varying vec3 localPos;
      void main(){
        vec4 p=vec4(position,1.);
        localPos=position;
        pigment=color;
        #ifdef USE_INSTANCING
          p=instanceMatrix*p;
          #ifdef FOLIAGE
            pigment*=.92+.135*fract(dot(instanceMatrix[3].xz,vec2(.179,.277)));
          #endif
        #endif
        #ifdef USE_INSTANCING_COLOR
          pigment*=instanceColor;
        #endif
        worldPos=(modelMatrix*p).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(worldPos,1.);
      }`,
    fragmentShader:
      commonShader +
      coverGL +
      sunGL +
      `
      varying vec3 pigment;
      varying vec3 worldPos;
      varying vec3 localPos;
      void main(){
        vec3 N=normalize(cross(dFdx(worldPos),dFdy(worldPos)));
        #if defined(FOLIAGE) || defined(STONE)
          vec2 uv=worldPos.xz+worldPos.y*vec2(.51,-.47);
          vec4 grain=texture2D(noiseMap,uv*.122);
          vec4 region=texture2D(noiseMap,uv*.023);
          N=normalize(N+.41*vec3(grain.g-.5,region.a-.5,grain.b-.5));
          vec3 tone=pigment;
          #ifdef FOLIAGE
            float leaves=smoothstep(.01,.067,pigment.g-pigment.r);
            float variation=.622+.414*grain.a+.262*region.r;
            float top=smoothstep(1.,11.,localPos.y);
            tone*=variation*mix(.84,1.04,top);
            N=normalize(mix(N,vec3(0.,1.,0.),.32*leaves));
            float dense=canopyShade(texture2D(coverMap,groundUV(worldPos.xz)).rg);
            float wide=smoothstep(220.,940.,range);
            tone*=mix(vec3(.915,.90,.96),vec3(.624,.658,.757),dense*(.67+.33*wide));
            tone.r+=.014*variation*leaves;
          #else
            float contour=sin(dot(worldPos,vec3(.21,5.9,-1.7))+region.r*5.2+.67*grain.r);
            float seams=1.-smoothstep(.0,.145,abs(region.a-.43+.12*(grain.r-.5)));
            float moisture=1.-smoothstep(.09,.92,worldPos.y+.36*(region.a-.5));
            tone*=.72+.35*grain.r+.2*region.r+.067*contour-.11*seams;
            tone=mix(tone,vec3(.274,.297,.175),.31*moisture*smoothstep(.28,.65,region.r));
            tone*=1.-.33*moisture;
          #endif
          vec3 c=lit(worldPos,N,tone);
        #else
        vec3 c=lit(worldPos,N,pigment);
        // Amber glow from vehicle windows and lights in the evening.
        float windowPane=1.-smoothstep(.012,.024,distance(pigment,vec3(.13725,.251,.29)));
        float lamp=step(.93,pigment.r)*step(.56,pigment.g)*(1.-step(.56,pigment.b));
        float block=step(.24,fract(sin(dot(floor(worldPos.xz/7.),vec2(23.4,61.91)))*728.143));
        c=mix(c,vec3(1.,.693,.295),max(windowPane*block,lamp*.66)*(1.-day)*.97);
        c=mix(c,vec3(.12,.45,.44)*sunlight,.23*smoothstep(-.4,.15,.08-worldPos.y));
        #endif
        gl_FragColor=vec4(atm(c,worldPos),1.);
      }`,
  });
}
import { common as commonShader } from './common.js';
