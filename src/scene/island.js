import * as T from '../../vendor/three/three.module.min.js';
import { project, ROT } from '../geo.js';
import { common, gridTexture, paint, path, texture, uniform } from './common.js';

export const settlements = [
  ['Коломбо', 79.86, 6.927],
  ['Галле', 80.217, 6.032],
  ['Тринкомали', 81.23, 8.587],
  ['Джафна', 80.014, 9.663],
  ['Канди', 80.635, 7.29],
  ['Аругам-Бей', 81.836, 6.84],
  ['Негомбо', 79.84, 7.21],
  ['Мирисса', 80.456, 5.944],
  ['Унаватуна', 80.249, 6.01],
  ['Хиккадува', 80.102, 6.138],
  ['Велигама', 80.429, 5.975],
  ['Коггала', 80.32, 5.991],
  ['Мидигама', 80.391, 5.965],
  ['Матара', 80.535, 5.951],
  ['Тангалле', 80.798, 6.027],
  ['Хирикетия', 80.704, 5.963],
  ['Калпития', 79.766, 8.23],
  ['Маннар', 79.9, 8.98],
  ['Баттикалоа', 81.696, 7.723],
  ['Муллайтиву', 80.813, 9.27],
].map(([name, lon, lat]) => ({ name, lon, lat, ...project(lon, lat) }));

function countryMask(island) {
  const scale = 600,
    W = 1620,
    H = 2520;
  const ctx = paint(W, H);
  ctx.setTransform(scale / island.scale, 0, 0, -scale / island.scale, -79.4 * scale, 10 * scale);
  for (const [color, thickness] of [
    ['#002000', 0.68],
    ['#004000', 0.28],
    ['#007000', 0.095],
    ['#009d00', 0.038],
    ['#00cb00', 0.009],
  ]) {
    ctx.strokeStyle = color;
    ctx.lineJoin = 'round';
    ctx.lineWidth = thickness * island.scale;
    for (const ring of island.rings) {
      path(ctx, ring);
      ctx.stroke();
    }
  }
  ctx.fillStyle = '#fffa00';
  for (const ring of island.rings) {
    path(ctx, ring);
    ctx.fill();
  }
  return texture(ctx.canvas);
}

export function nationalMap(assets, u) {
  const root = new T.Group();
  u.mask = uniform(countryMask(assets.island));
  u.relief = uniform(gridTexture(assets.relief, 541, 841));
  const grid = /* glsl */ `
    uniform sampler2D mask,relief;
    vec2 gridUV(vec2 p){
      vec2 eastSouth=vec2(dot(p,vec2(.927183855,-.374606593)),dot(p,vec2(.374606593,.927183855)));
      return (vec2(.962,4.0265)+eastSouth/vec2(110710.,110586.))/vec2(2.7,4.2);
    }
    float dem(vec2 uv) {
      float val=texture2D(relief,uv).r*52.577;
      return val*val;
    }
    varying vec3 vWorld;
    varying vec2 vUV;
  `;
  const land = new T.ShaderMaterial({
    uniforms: u,
    vertexShader:
      common +
      grid +
      `
      void main(){
        vUV=gridUV(position.xz);
        float y=dem(vUV)*mix(1.2,9.,smoothstep(6000.,340000.,range));
        vWorld=vec3(position.x,2.+y,position.z);
        gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
      }`,
    fragmentShader:
      common +
      grid +
      `
      void main(){
        float coast=texture2D(mask,vUV).r;
        if(coast<.42) discard;
        vec2 p=vWorld.xz;
        vec4 n=texture2D(noiseMap,p*.000013);
        vec4 f=texture2D(noiseMap,p*.000041);
        vec4 detail=texture2D(noiseMap,p*.00087);
        float h=dem(vUV);
        float dx=dem(vUV+vec2(.001849,0.))-dem(vUV-vec2(.001849,0.));
        float dz=dem(vUV+vec2(0.,.001189))-dem(vUV-vec2(0.,.001189));
        vec3 N=normalize(vec3(-dx*.0054,1.,-dz*.0054));
        vec3 s=normalize(vec3(sun.x,.53,sun.z));
        float shade=.675+.39*max(0.,dot(N,s));
        float vegetation=smoothstep(.03,.93,n.r*.48+f.a*.17+.21*f.r+.4*(vUV.y-.24)+h/510.);
        vec3 land=mix(vec3(.735,.706,.392),vec3(.103,.363,.223),vegetation);
        land=mix(land,vec3(.327,.57,.239),.12+.26*n.a);
        land=mix(land,vec3(.609,.605,.361),smoothstep(1400.,2200.,h)*.59);
        land*=.69+.22*f.r+.22*detail.r+.15*n.r;
        float edge=texture2D(mask,vUV+vec2(.001,0.)).r*texture2D(mask,vUV-vec2(.001,0.)).r*
                  texture2D(mask,vUV+vec2(0.,.00061)).r*texture2D(mask,vUV-vec2(0.,.00061)).r;
        land=mix(vec3(.969,.854,.609),land,.4+.6*smoothstep(.4,.96,edge));
        gl_FragColor=vec4(land*sunlight*shade,1.);
      }`,
  });
  const xy = project(80.75, 7.9);
  const surface = new T.PlaneGeometry(2.7 * 110710, 4.2 * 110586, 297, 462);
  surface
    .rotateX(-Math.PI / 2)
    .rotateY(ROT)
    .translate(xy.x, 0, xy.z);
  root.add(new T.Mesh(surface, land));
  const water = new T.ShaderMaterial({
    uniforms: u,
    depthWrite: false,
    side: T.DoubleSide,
    vertexShader:
      grid +
      `
      void main(){
        vWorld=position;
        vUV=gridUV(position.xz);
        gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
      }`,
    fragmentShader:
      common +
      grid +
      `
      uniform vec2 approach;
      uniform float wavePeriod;
      void main(){
        vec2 p=vWorld.xz;
        float n=texture2D(noiseMap,p*.0000021).r;
        float f=texture2D(noiseMap,p*.000016).r;
        float detail=texture2D(noiseMap,p*.000108).a;
        vec2 field=texture2D(mask,vUV).rg;
        float inside=step(0.,vUV.x)*step(0.,vUV.y)*step(vUV.x,1.)*step(vUV.y,1.);
        float d=field.g*inside*smoothstep(0.,.04,min(min(vUV.x,1.-vUV.x),min(vUV.y,1.-vUV.y)));
        vec3 ocean=mix(vec3(.013,.146,.271),vec3(.014,.381,.525),.42*n+.17*f+.07*detail);
        ocean=mix(ocean,vec3(.026,.648,.666),sat(d*(.66+.48*n)));
        ocean+=.013*smoothstep(.52,.98,detail);
        float sets=.5+.5*cos(dot(approach,p)*.00084+n*17.+time*TAU/wavePeriod);
        ocean+=vec3(.015,.041,.054)*pow(sets,6.)*smoothstep(.2,.8,f);
        float near=.78*texture2D(mask,vUV+vec2(.0008,.0006)).g+.22*detail;
        ocean+=vec3(.41,.44,.38)*smoothstep(.74,.97,inside*max(d,near));
        ocean*=mix(vec3(.12,.2,.39),vec3(1.),day);
        ocean=mix(ocean,ocean*vec3(1.9,.8,.71),warm);
        gl_FragColor=vec4(ocean,1.);
      }`,
  });
  const plane = new T.Mesh(new T.PlaneGeometry(10000000, 10000000).rotateX(-Math.PI / 2), water);
  plane.renderOrder = -15;
  root.add(plane);
  return root;
}
