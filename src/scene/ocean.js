import * as T from '../../vendor/three/three.module.min.js';
import { common, uniform } from './common.js';
import { coastGL } from './ground.js';
import { DEG, ROT, clamp } from '../geo.js';

export function axisFor(from) {
  const b = from * DEG - ROT;
  return { x: Math.sin(b), z: -Math.cos(b) };
}

// Wave-local coordinates: x runs along the crest, z points back out to sea.
// This expression is mirrored in the vertex shader so boards sit on the
// displaced surface, including during a time change. The profile's range is 1.
export function crestBend(x) {
  return 0.051 * Math.sin(x * 0.122) + 0.016 * Math.sin(x * 0.239);
}
export function shape(cycle, steep) {
  const a = cycle * Math.PI * 2;
  const phase = a + (0.47 + 0.23 * steep) * Math.sin(a) - (0.48 + 0.19 * steep) * (1 - Math.cos(a));
  const u = 0.5 + 0.5 * Math.cos(phase);
  const lip = 0.47 + steep * 0.49;
  return u * (1 - lip) + u ** (4 + 10 * steep) * lip - (0.37 - 0.24 * steep);
}
// Keep a crest under the same board when changing the forecast period.
// The offset is measured in cycles. Animation time itself stays monotonic.
export function waveCycle(w, t) {
  return t / (w.period || 8) + (w.phaseOffset ?? 0);
}
export function preservePhase(previous, w, t) {
  const phaseOffset = previous ? waveCycle(previous, t) - t / (w.period || 8) : 0;
  return { ...w, phaseOffset };
}
export function localSurface(w, x, z, t) {
  if (!(w.period > 0 && w.length > 0)) return 0;
  const phase = z / w.length + waveCycle(w, t) + crestBend(x);
  return w.height * shape(phase, w.steep) + Math.sin(z * 1.72 + x * 0.72 + t * 2.7) * w.chop * 0.046;
}

const waveGL = /* glsl */ `
uniform vec2 focus, offshore, approach, windVec;
uniform float height, cycles,wavelength,deepLength,steep,chop,side,spotDetail,showReef;
uniform vec4 trail;
uniform sampler2D breakers;
uniform float windSpeed;
vec3 atCoast(vec2 p){
  return texture2D(breakers,vec2(groundUV(p).x,.5)).rgb*vec3(255.,5.,1.);
}
float bend(float x){return .051*sin(x*.122)+.016*sin(x*.239);}
vec2 toWave(vec2 offset) {return vec2(dot(offset,vec2(offshore.y,-offshore.x)),dot(offset,offshore));}
float profile(float cycle) {
  float a=cycle*TAU;
  float phase=a+(.47+.23*steep)*sin(a)-(.48+.19*steep)*(1.-cos(a));
  float u=.5+.5*cos(phase);
  return mix(u,pow(u,4.+10.*steep),.47+.49*steep)-(.37-.24*steep);
}
varying vec3 vWorld;
varying vec4 vField;
varying float vBlend;
`;
const vertexShader =
  common +
  coastGL +
  waveGL +
  /* glsl */ `
void main(){
  // Project a regular view grid onto the water. Samples remain concentrated
  // near the viewer as the camera travels from kilometres to a few metres.
  vec2 ndc=position.xy*vec2(1.11,1.43);
  vec3 ray=vec3(ndc.x/projectionMatrix[0][0],ndc.y/projectionMatrix[1][1],-1.)*mat3(viewMatrix);
  float limit=max(4500.,range*6.);
  float travel=min(limit,cameraPosition.y/max(.00005,-ray.y));
  vec2 p=cameraPosition.xz+travel*ray.xz;
  float d=distanceToLand(p);
  float dep=texture2D(depthMap,demUV(p)).r*25.5;
  float mask=texture2D(noiseMap,p*.00104).r;
  float variation=texture2D(noiseMap,p*.00039).r;
  float speed=cycles;
  float waveBase=dot(p,normalize(mix(approach,offshore,.61)))/deepLength;
  // Integrate an inverse wavelength which grows in shallow water.
  float refraction=(1./wavelength-1./deepLength)*116.*(1.-exp(-max(0.,d)/116.));
  float regional=waveBase+speed+refraction+.116*mask+.39*variation
      +.071*sin(.029*p.x)+.051*sin(.049*p.x+.015*p.y+speed*.32);
  float swell=profile(regional)+.073*sin(.143*p.x+.097*p.y+speed*8.01);
  vec2 q=toWave(p-focus);
  // Preserve the actual height and wavelength in close-up. The overview
  // uses whitewater/colour instead of scaling up the surfers.
  float tight=spotDetail*(1.-smoothstep(82.,158.,length(q)));
  float nearPhase=q.y/wavelength + speed + bend(q.x);
  // Distant white caps are subpixel. Soften their shape before the
  // projected grid becomes too coarse to resolve a near-breaking lip.
  float farSea=smoothstep(max(36.,range*1.48),max(83.,range*2.91),travel);
  float nearProfile=mix(profile(nearPhase),.34*cos(nearPhase*TAU),farSea);
  float detail=height*nearProfile+sin(q.y*1.72+q.x*.72+time*2.7)*chop*.046;
  float waterline=(.121*sin(.42*p.x+speed*TAU)+.108*cos(.163*p.x+time)+.07*sin(p.y+time));
  float atten=1.-smoothstep(max(range*1.5,84.),max(range*3.4,212.),travel);
  float elevation=mix(swell*height,detail,tight)*atten*smoothstep(0.,9.,d)+waterline*(1.-smoothstep(0.,9.,d));
  vWorld=vec3(p.x,elevation,p.y);
  vField=vec4(regional,d,dep,nearPhase);
  vBlend=tight;
  gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
}`;

const fragmentShader =
  common +
  coastGL +
  waveGL +
  /* glsl */ `
void main(){
  vec2 p=vWorld.xz;
  vec2 q=toWave(p-focus);
  vec3 eye=cameraPosition-vWorld;
  float dist=length(eye);
  eye/=dist;
  float d=distanceToLand(p);
  if(d< -4.)discard;
  float fTime=cycles;
  float deltaT=.00047*time;
  vec2 texMove=offshore*deltaT;
  vec4 big=texture2D(noiseMap,p*.00052+vec2(.22,.74));
  vec4 mid=texture2D(noiseMap,p*.00177+texMove*.37);
  vec4 fine=texture2D(noiseMap,vec2(p.x,p.y*1.23)*.0076+texMove*.81);
  float detail=1.-smoothstep(44.,380.,dist);
  vec4 small=texture2D(noiseMap,p*.038-offshore*deltaT*2.3+windVec*time*(.0011+.0005*windSpeed));
  vec4 fleck=texture2D(noiseMap,p*.135+offshore*deltaT*3.1+windVec*time*(.0017+.0007*windSpeed));
  float noise=.53*mid.r+.31*fine.r+.16*big.a;
  float fractal=mix(.47*fine.r+.53*mid.a,.4*small.r+.35*fleck.r+.25*fine.a,detail);

  // The regional depth and a rough coral/sand pattern colour the water.
  float bottom=texture2D(depthMap,demUV(p)).r*25.5;
  bottom=max(0.,bottom+max(0.,abs(p.y)-3000.)*.006);
  vec3 spot=atCoast(p);
  float contrast=mix(1.,1.43,smoothstep(220.,2000.,range));
  float refracted=max(0.,d/contrast+11.*(noise-.5)+3.*(fractal-.5));
  float reef=smoothstep(.43,.75,noise*.91+.09*fractal);
  float reefArea=reef*smoothstep(3.,21.,d)*(1.-smoothstep(38.,182.,refracted));
  float depth=.79*smoothstep(0.,167.,refracted)+.21*smoothstep(0.,15.,bottom);
  vec3 color=mix(vec3(.48,.903,.782),vec3(.015,.676,.649),smoothstep(0.,38.,refracted));
  color=mix(color,vec3(.018,.335,.483),smoothstep(34.,130.,refracted+.85*bottom));
  color=mix(color,vec3(.028,.216,.368),smoothstep(81.,320.,refracted));
  color=mix(color,vec3(.031,.431,.423),reefArea*(.39+spot.z*.37));
  color=mix(color,vec3(.783,.864,.726),.88*(1.-smoothstep(-.4,6.,d)));
  color+=vec3(.037,.068,.071)*(.49-big.r);
  color+=vec3(.04,.081,.082)*(.52-mid.a);

  // The regional view resolves shoaling waves on each part of the shelf.
  // Break location, height and type are interpolated from the 23 stations.
  float phase=vField.x+.069*(mid.a-.5)+.024*(fine.r-.5);
  float cycle=fract(phase+.5)-.5;
  float peak=cos(TAU*phase);
  float ridge=pow(.5+.5*peak,4.);
  float wave=sin(TAU*phase);
  float variance=.48*mid.r+.28*fine.r+.24*big.r;
  float shoaling=1.-smoothstep(spot.x-7.,spot.x+65.,d);
  float zone=.32+.68*smoothstep(.21,.76,variance+.061*sin(p.x*.081));
  float power=sat(.37+spot.y*.51);
  float breakZone=shoaling*zone*power;
  float width=(.046+.066*breakZone)*(.62+.76*fractal);
  float comb=1.-smoothstep(width*.18,width,abs(cycle-(fractal-.5)*.057));
  float wake=1.-smoothstep(.0,.24,cycle);
  wake*=step(0.,cycle)*smoothstep(.38,.754,fractal);
  float wash=pow(max(0.,1.-abs(cycle-.072)*2.),2.2)*smoothstep(.56,.8,fractal);
  float foam=breakZone*sat(comb*(.83+.24*fine.a)+.75*wake+.84*wash);
  foam+=.11*smoothstep(.73,.88,fractal)*sat(.23+chop+.52*breakZone);
  float fwidthPhase=fwidth(phase);
  foam*=1.-smoothstep(.19,.62,fwidthPhase);
  float lightBand=(ridge*.126-.082*wave)*(.37+.64*variance);
  lightBand*=1.-smoothstep(.19,.52,fwidthPhase);
  color+=vec3(.44,.94,1.)*lightBand*(.28+fractal);
  color+=vec3(.024,.081,.096)*(fine.a-.5);

  // Surface normals combine animated capillary waves, wind chop and the
  // actual slope of the displaced near mesh. Fresnel picks up sky light.
  vec2 ripples=(fine.gb-.5)*.11+(mid.gb-.5)*.073+
    ((small.gb-.5)*.088+(fleck.gb-.5)*.064)*(.83+1.3*chop);
  vec3 meshN=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
  meshN*=sign(meshN.y);
  vec3 N=normalize(vec3(ripples.x,1.,ripples.y)+
    vec3(offshore.x,0.,offshore.y)*wave*.087*(1.-vBlend)+(meshN-vec3(0.,1.,0.))*vBlend*(1.-smoothstep(46.,104.,dist)));
  vec3 reflectRay=reflect(-eye,N);
  float fres=pow(1.-sat(dot(N,eye)),3.48);
  vec3 reflected=skyColor(reflectRay);
  float crest=smoothstep(.01,.66,vWorld.y/max(.1,height));
  float gradient=dot(N,sun)-sun.y;
  vec3 lit=color+vec3(.21,.48,.42)*gradient;
  lit+=vec3(.032,.16,.135)*crest;
  lit+=vec3(.56,.91,.93)*(.094+.052*detail)*(fractal-.5);
  color=mix(color,lit,vBlend);
  color*=mix(vec3(.14,.258,.386),vec3(1.),day);
  color*=mix(vec3(1.),vec3(.87,.64,.74),warm);
  color=mix(color,reflected,sat(fres*.57+.011));

  float gloss=max(dot(normalize(eye+sun),N),0.);
  float glitter=.33*pow(gloss,450.)+.087*pow(gloss,85.)+.023*pow(gloss,12.);
  // Broken cap along the peeling edge at surfer scale.
  float nearCycle=fract(vField.w+.5)-.5;
  float along=side==0.?abs(q.x):q.x*side;
  float front=q.y+along*.53-10.-6.3*(fine.r-.5);
  float breaking=.67*(1.-smoothstep(-5.,5.,front))+.33*(1.-smoothstep(-3.,51.,q.y));
  float strip=abs(nearCycle+.017+(small.r-.5)*.052+(fractal-.5)*.042)*clamp(wavelength/26.,1.,1.82);
  float lip=(1.-smoothstep(.017,.077+.056*(fractal-.5),strip))*
    smoothstep(.146,.474,small.a*.36+.3*fractal+.34*fleck.r+.13);
  float cells=1.-smoothstep(.017,.158,abs(small.a-.45+.22*(fleck.r-.5)));
  float trailFoam=(1.-smoothstep(.017,.281,nearCycle))*
    smoothstep(-.027,.049,nearCycle+.08*(fractal-.5))*
    (.039+.28*cells+.78*smoothstep(.548,.81,small.r+.21*fleck.r));
  float nearFoam=(lip+.88*trailFoam)*(.115+.885*breaking)*(.78+.36*fleck.a);
  float dn=length(vec2(q.x-trail.x,(q.y-trail.y)*2.6));
  float behind=trail.z*(trail.x-q.x);
  float washWidth=.18+max(0.,behind)*.34;
  float trace=abs(q.y-trail.y-behind*.62);
  nearFoam+=trail.w*smoothstep(0.,1.,behind)*(1.-smoothstep(1.5,6.6,behind))*
    (1.-smoothstep(washWidth*.4,washWidth*1.4,trace))*(.43+.75*fleck.r);
  color*=1.-trail.w*.42*(1.-smoothstep(.2,1.5,dn));
  foam=mix(foam,sat(nearFoam),vBlend);
  foam*=smoothstep(.04,.65,mix(spot.y,height,vBlend));
  // Shallow uprush follows the actual coast even away from a surf spot.
  float runup=d-.9*sin(p.x*.4+fTime*TAU)-1.2*sin(fTime*TAU+.12*p.x)-.82*fine.a;
  float swash=1.-smoothstep(.81,2.14,runup+1.32*(fractal-.46));
  swash=max(swash,(1.-smoothstep(1.,6.1,runup))*smoothstep(.37,.68,fractal));
  foam=max(foam,.92*swash);
  foam=max(foam,smoothstep(.81,.985,fleck.a)*detail*.65);
  vec3 foamTint=mix(vec3(.18,.31,.40),vec3(.922,.992,.969),day);
  foamTint=mix(foamTint,vec3(1.,.775,.63),warm*.75);
  color=mix(color,foamTint,sat(foam*(.88+.23*fleck.a)));
  float sunTrails=smoothstep(.3,.93,dot(normalize(eye.xz),-normalize(sun.xz)));
  float dust=pow(max(0.,dot(normalize(vec3(ripples.x,.46,ripples.y)),normalize(sun+eye))),93.);
  glitter+=dust*.28*(.18+sunTrails);
  color+=glitter*mix(vec3(1.,.96,.79),vec3(1.,.48,.22),warm)*day*(1.-.18*cloud);
  // Optional overlay reveals modelled shallows, never a navigational chart.
  float contours=1.-smoothstep(.015,.083,abs(fract(bottom*.33)-.5));
  color=mix(color,vec3(.5,1.,.71),showReef*(contours*.37+.2*reefArea)*(1.-smoothstep(5.,21.,bottom)));
  gl_FragColor=vec4(atm(color,vWorld),1.);
}`;

// On a wide view the mesh already samples the water column at every
// vertex. Reuse those samples and omit capillary-scale specular lighting.
const chartFragment =
  common +
  coastGL +
  waveGL +
  /* glsl */ `
void main(){
  vec2 p=vWorld.xz;
  float d=vField.y;
  if(d< -4.)discard;
  float bottom=vField.z;
  vec3 spot=atCoast(p);
  vec4 big=texture2D(noiseMap,p*.00052+vec2(.22,.74));
  vec4 mid=texture2D(noiseMap,p*.00177+offshore*(time*.00023));
  vec4 fine=texture2D(noiseMap,p*.0063+offshore*(time*.00123));
  float n=.53*mid.r+.31*fine.r+.16*big.a;
  float q=.47*fine.r+.53*mid.a;
  float contrast=mix(1.,1.43,smoothstep(220.,2000.,range));
  float dp=max(0.,d/contrast+11.*(n-.5)+3.*(q-.5));
  float reef=smoothstep(.43,.75,n)*smoothstep(3.,21.,d)*(1.-smoothstep(38.,182.,dp));
  vec3 c=mix(vec3(.48,.903,.782),vec3(.015,.676,.649),smoothstep(0.,38.,dp));
  c=mix(c,vec3(.018,.335,.483),smoothstep(34.,130.,dp+.85*bottom));
  c=mix(c,vec3(.028,.216,.368),smoothstep(81.,320.,dp));
  c=mix(c,vec3(.031,.431,.423),reef*(.39+spot.z*.37));
  c+=vec3(.037,.068,.071)*(.49-big.r)+vec3(.04,.081,.082)*(.52-mid.a);
  float phase=vField.x+.069*(mid.a-.5)+.024*(fine.r-.5);
  float cycle=fract(phase+.5)-.5;
  float crest=clamp(1.-abs(cycle)*4.,0.,1.);
  float zone=.32+.68*smoothstep(.19,.85,n+.061*sin(p.x*.081));
  float shoaling=1.-smoothstep(spot.x-7.,spot.x+65.,d);
  float energy=shoaling*zone*sat(.37+spot.y*.51);
  float band=(.046+.066*energy)*(.62+.76*q);
  float comb=1.-smoothstep(band*.18,band,abs(cycle-(q-.5)*.057));
  float tail=step(0.,cycle)*(1.-smoothstep(0.,.24,cycle))*smoothstep(.38,.754,q);
  float foam=energy*sat(comb*(.64+.65*fine.a)+.83*tail+smoothstep(.59,.83,q)*step(.3,crest));
  float resolved=1.-smoothstep(.2,.52,fwidth(phase));
  c+=vec3(.44,.94,1.)*(.126*crest*crest-.074*sin(TAU*phase))*(.37+.64*n)*(.28+q)*resolved;
  c+=vec3(.023,.081,.091)*(fine.a-.5);
  c=mix(c,vec3(.953,.99,.97),max(foam*resolved*smoothstep(.04,.65,spot.y),1.-smoothstep(1.,4.7,d+3.*(q-.5))));
  if(showReef>.5){
    float contours=1.-smoothstep(.015,.083,abs(fract(bottom*.33)-.5));
    c=mix(c,vec3(.5,1.,.71),(contours*.37+.2*reef)*(1.-smoothstep(5.,21.,bottom)));
  }
  c*=mix(vec3(.14,.258,.386),vec3(1.),day);
  c*=mix(vec3(1.),vec3(.87,.64,.74),warm);
  gl_FragColor=vec4(c,1.);
}`;

export function ocean(uniforms, low) {
  const profile = new Uint8Array(1792 * 4);
  const breaks = new T.DataTexture(profile, 1792, 1);
  breaks.magFilter = breaks.minFilter = T.LinearFilter;
  function setStations(stations, terrain) {
    const widths = stations.map(w => clamp(terrain ? terrain.distance(w.x, w.z) : 78, 12, 225));
    for (let i = 0; i < 1792; i++) {
      const x = i * 8 - 6140;
      let total = 0.016,
        shallow = 1.3,
        energy = 0.014,
        steepness = 0.008;
      for (let j = 0; j < stations.length; j++) {
        const w = stations[j];
        const radius = (x - w.x) / (w.width * 0.77);
        const weight = 1 / (1 + radius * radius * radius * radius);
        shallow += widths[j] * weight;
        energy += weight * w.height;
        steepness += w.steep * weight;
        total += weight;
      }
      profile[4 * i] = shallow / total;
      profile[4 * i + 1] = clamp((energy / total) * 51, 0, 255);
      profile[4 * i + 2] = clamp(steepness / total) * 255;
      profile[4 * i + 3] = 255;
    }
    breaks.needsUpdate = true;
  }
  Object.assign(uniforms, {
    breakers: uniform(breaks),
    windSpeed: uniform(0),
    focus: uniform(new T.Vector2()),
    offshore: uniform(new T.Vector2()),
    approach: uniform(new T.Vector2()),
    windVec: uniform(new T.Vector2()),
    height: uniform(1),
    cycles: uniform(0),
    wavelength: uniform(40),
    deepLength: uniform(150),
    steep: uniform(0.7),
    chop: uniform(0.18),
    side: uniform(0),
    spotDetail: uniform(0),
    trail: uniform(new T.Vector4()),
    showReef: uniform(0),
  });
  const seg = low ? 206 : 344;
  const material = new T.ShaderMaterial({ uniforms, vertexShader, fragmentShader, side: T.DoubleSide });
  const chart = new T.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader: chartFragment,
    side: T.DoubleSide,
  });
  const fullGrid = new T.PlaneGeometry(2, 2, seg, Math.round(seg * 0.74));
  const mapGrid = new T.PlaneGeometry(2, 2, low ? 121 : 210, low ? 95 : 152);
  const mesh = new T.Mesh(fullGrid, material);
  function detail(v, preview) {
    const wide = (v.range > 402 && v.pitch > 0.59) || preview;
    mesh.geometry = wide ? mapGrid : fullGrid;
    mesh.material = wide ? chart : material;
  }
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  function setWaves(w, conditions, stations = [w], terrain) {
    setStations(stations, terrain);
    uniforms.focus.value.set(w.x, w.z);
    const n = axisFor(w.from),
      a = axisFor(conditions.waveFrom ?? w.from),
      air = axisFor(w.windFrom ?? w.from);
    uniforms.offshore.value.set(n.x, n.z);
    uniforms.approach.value.set(a.x, a.z);
    uniforms.windVec.value.set(air.x, air.z);
    uniforms.height.value = w.height;
    uniforms.windSpeed.value = w.wind;
    uniforms.wavelength.value = w.length || 25;
    uniforms.deepLength.value = clamp(w.deepLength, 28, 330);
    uniforms.steep.value = w.steep;
    uniforms.chop.value = w.chop;
    uniforms.side.value = w.side === 'left' ? -1 : w.side === 'right' ? 1 : 0;
  }
  return { mesh, setWaves, detail };
}
