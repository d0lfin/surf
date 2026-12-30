import * as T from '../../vendor/three/three.module.min.js';
import { common, uniform } from './common.js';
import { coastGL } from './ground.js';
import { sunGL } from './light.js';
import { DEG, ROT, clamp } from '../geo.js';
import { G } from '../waves.js';

export function axisFor(from) {
  const b = from * DEG - ROT;
  return { x: Math.sin(b), z: -Math.cos(b) };
}

// Two representative linear waves outside the surf zone. The phase
// increases toward the source, so a crest travels away from that source.
// A sinusoid of amplitude Hs / √8 has the variance Hs² / 16.
export function offshoreTrain(ray) {
  const { x, z } = axisFor(ray.from);
  const length = (G * ray.period ** 2) / (2 * Math.PI);
  return [x / length, z / length, 1 / ray.period, ray.height / Math.sqrt(8)];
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
uniform vec4 trainA, trainB;
uniform float height, cycles,wavelength,deepLength,steep,chop,side,spotDetail,showReef;
uniform vec4 trail, leftTouch, rightTouch, landing;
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
varying vec3 vTrains;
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
  // Fold the last rows towards the eye. A projected grid ending on the
  // y=0 plane can otherwise reveal a gap below a rising foreground crest.
  travel*=1.-.997*smoothstep(.71,1.,-position.y)*(1.-smoothstep(80.,160.,range));
  vec2 p=cameraPosition.xz+travel*ray.xz;
  // The image comparison uses a straight-down orthographic camera.
  if(projectionMatrix[3][3]>.5){
    p=cameraPosition.xz+vec2(ndc.x,-ndc.y)/vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
    travel=range;
  }
  float d=distanceToLand(p);
  float dep=texture2D(depthMap,demUV(p)).r*25.5;
  float mask=texture2D(noiseMap,p*.00104).r;
  float variation=texture2D(noiseMap,p*.00039).r;
  float speed=cycles;
  float waveBase=dot(p,normalize(mix(approach,offshore,.61)))/deepLength;
  // Refraction follows the broad continental shelf. Using only the
  // distance to the nearest rock would wrap an entire swell into a
  // concentric ring around each islet and the tips of the breakwaters.
  float mainland=texture2D(breakers,vec2(groundUV(p).x,.5)).a*765.-393.;
  float crossShore=max(0.,p.y-mainland);
  float shoaling=mix(d,crossShore,.26+.61*smoothstep(32.,149.,crossShore-d));
  float refraction=(1./wavelength-1./deepLength)*116.*(1.-exp(-max(0.,shoaling)/116.));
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
  // Keep the equivalent refracted breaker under the boards. Farther
  // offshore blend to the actual headings, wavelengths and frequencies.
  vTrains.xy=vec2(dot(p,trainA.xy)+time*trainA.z,dot(p,trainB.xy)+time*trainB.z)
      +vec2(.13*mask,.37+.12*variation);
  vTrains.z=step(.0001,trainB.w)*smoothstep(138.,410.,d)*smoothstep(3.,11.,dep);
  float sea=mix(swell*height,dot(cos(TAU*vTrains.xy),vec2(trainA.w,trainB.w)),vTrains.z);
  float elevation=mix(sea,detail,tight)*atten*smoothstep(0.,9.,d)+waterline*(1.-smoothstep(0.,9.,d));
  float sheltered=smoothstep(.03,.85,texture2D(coverMap,groundUV(p)).a);
  vWorld=vec3(p.x,elevation*(1.-sheltered),p.y);
  vField=vec4(regional,d,dep,nearPhase);
  vBlend=tight;
  gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
}`;

// Cover B is persistent optical brightness over water, not measured depth.
// The lagoon mask is independent of the distance from the oceanfront.
const shelfGL = /* glsl */ `
float offshoreLight(float band){
  vec2 resolved=1.-smoothstep(vec2(.2),vec2(.52),fwidth(vTrains.xy));
  vec2 weights=vec2(trainA.w,trainB.w);
  vec2 phase=TAU*vTrains.xy;
  vec2 beams=.048*cos(phase)-.034*sin(phase);
  return mix(band,dot(weights*resolved,beams)/max(.26,length(weights)),vTrains.z);
}
vec3 waterColour(float d,float bed,float light,float bottom,float noise,float fractal,out float reef){
  float contrast=mix(1.,1.24,smoothstep(220.,2000.,range));
  float offset=12.*(noise-.5)+3.6*(fractal-.5);
  float near=1.-smoothstep(80.,415.,d);
  float clarity=sat(light*1.16+.085*(fractal-.5));
  float shelf=mix(d/contrast,8.+174.*pow(1.-clarity,1.52),near*.67*smoothstep(3.,21.,d));
  float dp=max(0.,shelf+offset);
  float rock=smoothstep(.02,.94,-bed*(.74+.54*fractal));
  reef=max(rock,(1.-smoothstep(.055,.465,clarity))*smoothstep(3.,22.,d)*(1.-smoothstep(138.,335.,d)));
  vec3 c=mix(vec3(.481,.751,.638),vec3(.162,.507,.456),smoothstep(.0,46.,dp));
  c=mix(c,vec3(.099,.336,.364),smoothstep(35.,170.,dp+.69*bottom));
  c=mix(c,vec3(.071,.23,.293),smoothstep(119.,397.,dp));
  c=mix(c,vec3(.063,.233,.226)+vec3(.096,.152,.117)*fractal,reef*.72);
  c=mix(c,vec3(.771,.801,.63),(1.-rock)*.79*(1.-smoothstep(-.4,6.,d)));
  c=mix(c,vec3(.155,.275,.232),rock*.46);
  float shoal=smoothstep(.0,.95,bed)*smoothstep(1.,12.,d);
  vec3 bar=mix(vec3(.341,.421,.295),vec3(.739,.695,.482),sat(fractal+noise-.42));
  c=mix(c,bar,shoal*(.7-.41*smoothstep(6.,96.,d)));
  return c;
}
// Recurrent bright patches in five clear views affect the visibility of
// breaking crests. The wave's position, period and height remain dynamic.
float breakStrength(float d,float bed,vec2 spot,float signal,float variation){
  float shoaling=1.-smoothstep(spot.x-7.,spot.x+65.,d);
  float observed=smoothstep(.02,.84,signal);
  float ledge=observed*(1.-smoothstep(spot.x+32.,spot.x+144.,d));
  float beach=1.-smoothstep(7.,38.,d);
  float activity=max(beach,max(shoaling*(.36+.44*observed),.97*ledge));
  float zone=.08+.92*smoothstep(.36,.743,variation+.103*ledge);
  float bar=smoothstep(.0,.95,bed)*smoothstep(1.,18.,d);
  return activity*zone*sat(.37+spot.y*.51)*(1.-bar*.52);
}
vec3 estuary(vec2 p,float d,float light,float q,float fine){
  float band=texture2D(noiseMap,p*.00162).r;
  vec3 c=mix(vec3(.121,.237,.216),vec3(.238,.337,.267),smoothstep(.1,.93,band));
  // The Koggala outlet is markedly brighter than the sheltered lagoon.
  float amber=smoothstep(.09,.92,sqrt(max(0.,light)));
  c=mix(c,vec3(.624,.602,.37)+vec3(.157,.125,.082)*(band-.5),amber);
  c=mix(c,vec3(.474,.518,.346),.54*(1.-smoothstep(.0,15.,d)));
  return c+.061*(q-.5)+.046*(fine-.5);
}
`;

const fragmentShader =
  common +
  sunGL +
  coastGL +
  waveGL +
  shelfGL +
  /* glsl */ `
uniform vec4 immersed[8];
uniform vec3 skinTone;
// Approximate the limb just below the surface with tapered capsules on
// the solved joints. Trace through the water normal, fading with depth.
float submerged(vec3 ray,vec4 a,vec4 b) {
  vec3 axis=b.xyz-a.xyz, start=a.xyz-vWorld;
  vec3 line=axis-ray*dot(ray,axis);
  float k=sat(-dot(start,line)/max(.00001,dot(line,line)));
  vec3 joint=start+k*axis;
  float h=dot(joint,ray);
  float d=length(joint-h*ray)-mix(a.w,b.w,k);
  float blur=.009+.062*abs(h);
  return (1.-smoothstep(-blur,blur,d))*smoothstep(-.021,.014,h)*exp(-4.32*max(h,0.));
}
void main(){
  vec2 p=vWorld.xz;
  vec2 q=toWave(p-focus);
  vec3 eye=cameraPosition-vWorld;
  float dist=length(eye);
  eye/=dist;
  vec2 shore=shoreSample(p);
  float d=shore.x;
  if(d< -3.)discard;
  vec4 water=texture2D(coverMap,groundUV(p));
  float shelter=smoothstep(.04,.84,water.a);
  float openWater=1.-shelter;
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

  float bottom=texture2D(depthMap,demUV(p)).r*25.5;
  bottom=max(0.,bottom+max(0.,abs(p.y)-3000.)*.006);
  vec3 spot=atCoast(p);
  float reefArea;
  vec3 color=waterColour(d,shore.y,water.b,bottom,noise,fractal,reefArea);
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
  float breakZone=breakStrength(d,shore.y,spot.xy,water.g,variance+.084*sin(p.x*.081)+.105*reefArea);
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
  lightBand*=(1.-smoothstep(.19,.52,fwidthPhase))*(1.-.6*smoothstep(119.,402.,d));
  color+=vec3(.44,.94,1.)*offshoreLight(lightBand)*(.28+fractal);
  color+=vec3(.024,.081,.096)*(fine.a-.5);

  // Surface normals combine animated capillary waves, wind chop and the
  // actual slope of the displaced near mesh. Fresnel picks up sky light.
  vec2 ripples=(fine.gb-.5)*.11+(mid.gb-.5)*.073+
    ((small.gb-.5)*.088+(fleck.gb-.5)*.064)*(.83+1.3*chop);
  ripples*=mix(.39,1.,openWater);
  vec3 meshN=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
  meshN*=sign(meshN.y);
  vec3 N=normalize(vec3(ripples.x,1.,ripples.y)+
    vec3(offshore.x,0.,offshore.y)*wave*.087*openWater*(1.-vBlend)+(meshN-vec3(0.,1.,0.))*vBlend*(1.-smoothstep(46.,104.,dist)));
  vec3 reflectRay=reflect(-eye,N);
  float fres=pow(1.-sat(dot(N,eye)),3.48);
  vec3 reflected=skyColor(reflectRay);
  float crest=smoothstep(.01,.66,vWorld.y/max(.1,height));
  float gradient=dot(N,sun)-sun.y;
  vec3 lit=color+vec3(.21,.48,.42)*gradient;
  lit+=vec3(.032,.16,.135)*crest;
  lit+=vec3(.56,.91,.93)*(.094+.052*detail)*(fractal-.5);
  color=mix(color,lit,vBlend);
  color=mix(color,estuary(p,d,water.b,mid.r,small.r),shelter);
  if(d<45.)color*=mix(.76,1.,shadowAt(vWorld,sun.y));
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
  foam=mix(foam,sat(nearFoam),vBlend);
  // Board contact and stroke ripples use world metres. They remain on
  // the surface while a board banks and while the swimmer changes depth.
  if(dist<56. && trail.w>0.) {
    vec2 nose=vec2(sin(trail.z),cos(trail.z));
    float behind=dot(trail.xy-p,nose);
    float trace=abs(dot(p-trail.xy,vec2(nose.y,-nose.x)));
    float dn=length(vec2(trace*3.71,behind));
    float speed=min(1.,trail.w);
    float washWidth=.18+max(0.,behind)*.257;
    float tail=1.-smoothstep(washWidth*.28,washWidth*1.35,trace+.15*(fleck.r-.5));
    float shadow=1.-smoothstep(.5,1.58,dn);
    color*=1.-.39*shadow;
    foam*=1.-.37*shadow;
    float plume=smoothstep(.22,.91,behind)*(1.-smoothstep(1.34,6.1,behind));
    foam+=speed*plume*tail*(.177+1.06*smoothstep(.32,.68,fleck.r));
    float waterEdge=abs(dn-.91+(fleck.a-.5)*.24);
    foam+=speed*(1.-smoothstep(.046,.318,waterEdge))*(.31+.46*small.r);
  }
  if(dist<42. && (leftTouch.w+rightTouch.w+landing.w)>.001) {
    vec2 touch=vec2(length(p-leftTouch.xy),length(p-rightTouch.xy));
    vec2 size=vec2(leftTouch.z,rightTouch.z);
    vec2 rim=abs(touch-size+.053*(fleck.a-.5));
    vec2 rings=1.-smoothstep(vec2(.012),vec2(.078),rim);
    vec2 centre=1.-smoothstep(vec2(.046),size,touch);
    float stroke=dot(vec2(leftTouch.w,rightTouch.w),.6*rings+.76*centre);
    foam+=stroke*(.33+.94*fleck.a);
    if(landing.w>0.) {
      float r=length(p-landing.xy+.17*(small.gb-.5));
      float wave=1.-smoothstep(.037,.193,abs(r-landing.z+.28*(fleck.r-.5)));
      float aerated=1.-smoothstep(.18,.42+landing.z*.74,r);
      color*=1.-.48*landing.w*aerated;
      foam+=landing.w*(wave*.67+aerated)*(.14+1.22*fleck.r)*(.72+.56*small.r);
    }
  }
  foam*=smoothstep(.04,.65,mix(spot.y,height,vBlend));
  // Shallow uprush follows the actual coast even away from a surf spot.
  float runup=d-.9*sin(p.x*.4+fTime*TAU)-1.2*sin(fTime*TAU+.12*p.x)-.82*fine.a;
  float swash=1.-smoothstep(.81,2.14,runup+1.32*(fractal-.46));
  swash=max(swash,(1.-smoothstep(1.,6.1,runup))*smoothstep(.37,.68,fractal));
  foam=max(foam,.92*swash);
  foam=max(foam,smoothstep(.81,.985,fleck.a)*detail*.65);
  float impact=smoothstep(.02,.78,-shore.y)*smoothstep(.17,.72,fractal+.07*sin(6.28*fTime));
  foam=max(foam,.84*impact)*openWater;
  vec3 foamTint=mix(vec3(.18,.31,.40),vec3(.922,.992,.969),day);
  foamTint=mix(foamTint,vec3(1.,.775,.63),warm*.75);
  color=mix(color,foamTint,sat(foam*(.88+.23*fleck.a)));
  if(dist<22. && leftTouch.w+rightTouch.w>.001 &&
      min(length(p-leftTouch.xy),length(p-rightTouch.xy))<1.04) {
    vec3 ray=refract(-eye,N,.751);
    float tint=0.;
    for (int i=0; i<8; i+=4) {
      for (int j=0; j<3; ++j) tint=max(tint,submerged(ray,immersed[i+j],immersed[i+j+1]));
    }
    color=mix(color,skinTone*vec3(.62,.79,.83)*day+.19*color,
      tint*.87*(1.-.82*sat(foam))*(1.-.72*fres));
  }
  float sunTrails=smoothstep(.3,.93,dot(normalize(eye.xz),-normalize(sun.xz)));
  float dust=pow(max(0.,dot(normalize(vec3(ripples.x,.46,ripples.y)),normalize(sun+eye))),93.);
  glitter+=dust*.28*(.18+sunTrails);
  color+=glitter*mix(vec3(1.,.96,.79),vec3(1.,.48,.22),warm)*day*(1.-.18*cloud);
  // Optional overlay reveals modelled shallows, never a navigational chart.
  float contours=1.-smoothstep(.015,.083,abs(fract(bottom*.33)-.5));
  color=mix(color,vec3(.5,1.,.71),showReef*openWater*(contours*.37+.2*reefArea)*(1.-smoothstep(5.,21.,bottom)));
  gl_FragColor=vec4(atm(color,vWorld),1.);
}`;

// On a wide view the mesh already samples the water column at every
// vertex. Reuse those samples and omit capillary-scale specular lighting.
const chartFragment =
  common +
  coastGL +
  waveGL +
  shelfGL +
  /* glsl */ `
void main(){
  vec2 p=vWorld.xz;
  vec2 shore=shoreSample(p);
  float d=shore.x;
  if(d< -3.)discard;
  vec4 water=texture2D(coverMap,groundUV(p));
  float shelter=smoothstep(.04,.84,water.a);
  float openWater=1.-shelter;
  float bottom=vField.z;
  vec3 spot=atCoast(p);
  vec4 big=texture2D(noiseMap,p*.00052+vec2(.22,.74));
  vec4 mid=texture2D(noiseMap,p*.00177+offshore*(time*.00023));
  vec4 fine=texture2D(noiseMap,p*.0063+offshore*(time*.00123));
  float n=.53*mid.r+.31*fine.r+.16*big.a;
  float q=.47*fine.r+.53*mid.a;
  float reef;
  vec3 c=waterColour(d,shore.y,water.b,bottom,n,q,reef);
  c+=vec3(.037,.068,.071)*(.49-big.r)+vec3(.04,.081,.082)*(.52-mid.a);
  float phase=vField.x+.069*(mid.a-.5)+.024*(fine.r-.5);
  float cycle=fract(phase+.5)-.5;
  float crest=clamp(1.-abs(cycle)*4.,0.,1.);
  float energy=breakStrength(d,shore.y,spot.xy,water.g,n+.084*sin(p.x*.081)+.105*reef);
  float band=(.046+.066*energy)*(.62+.76*q);
  float comb=1.-smoothstep(band*.18,band,abs(cycle-(q-.5)*.057));
  float tail=step(0.,cycle)*(1.-smoothstep(0.,.24,cycle))*smoothstep(.38,.754,q);
  float foam=energy*sat(comb*(.64+.65*fine.a)+.83*tail+smoothstep(.59,.83,q)*step(.3,crest));
  float resolved=1.-smoothstep(.2,.52,fwidth(phase));
  float lightBand=(.126*crest*crest-.074*sin(TAU*phase))*(1.-.6*smoothstep(119.,402.,d));
  c+=vec3(.44,.94,1.)*offshoreLight(lightBand*resolved)*(.37+.64*n)*(.28+q);
  c+=vec3(.023,.081,.091)*(fine.a-.5);
  float surge=max(1.-smoothstep(.5,4.2,d+3.*(q-.5)),smoothstep(.08,.84,-shore.y)*smoothstep(.27,.75,q));
  c=mix(c,vec3(.953,.99,.97),max(foam*resolved*smoothstep(.04,.65,spot.y),surge));
  c=mix(c,estuary(p,d,water.b,mid.r,fine.r),shelter);
  if(showReef>.5 && openWater>.5){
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
      // The coast profile is encoded in 3 m intervals.
      const z = terrain?.wavefront(x) ?? 0;
      profile[4 * i + 3] = clamp(Math.round((z + 393) / 3), 0, 255);
    }
    breaks.needsUpdate = true;
  }
  Object.assign(uniforms, {
    breakers: uniform(breaks),
    windSpeed: uniform(0),
    focus: uniform(new T.Vector2()),
    offshore: uniform(new T.Vector2()),
    approach: uniform(new T.Vector2()),
    trainA: uniform(new T.Vector4(0, 0, 0, 0)),
    trainB: uniform(new T.Vector4(0, 0, 0, 0)),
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
    leftTouch: uniform(new T.Vector4()),
    rightTouch: uniform(new T.Vector4()),
    landing: uniform(new T.Vector4()),
    immersed: uniform(Array.from({ length: 8 }, () => new T.Vector4())),
    skinTone: uniform(new T.Color()),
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
  const closeGrid = low && new T.PlaneGeometry(2, 2, 108, 80);
  const mapGrid = new T.PlaneGeometry(2, 2, low ? 121 : 210, low ? 95 : 152);
  const mesh = new T.Mesh(fullGrid, material);
  function detail(v, preview, economy) {
    const wide = (v.range > 402 && v.pitch > 0.59) || preview;
    mesh.geometry = wide ? mapGrid : (economy && closeGrid) || fullGrid;
    mesh.material = wide ? chart : material;
  }
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  function setWaves(w, conditions, stations = [w], terrain) {
    setStations(stations, terrain);
    uniforms.focus.value.set(w.x, w.z);
    const n = axisFor(w.from),
      a = axisFor(w.arrivalFrom ?? conditions.waveFrom ?? w.from),
      air = axisFor(w.windFrom ?? w.from);
    uniforms.offshore.value.set(n.x, n.z);
    uniforms.approach.value.set(a.x, a.z);
    if (w.crossing) {
      uniforms.trainA.value.fromArray(offshoreTrain(w.systems[0]));
      uniforms.trainB.value.fromArray(offshoreTrain(w.systems[1]));
    } else {
      uniforms.trainA.value.set(0, 0, 0, 0);
      uniforms.trainB.value.set(0, 0, 0, 0);
    }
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
