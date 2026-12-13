import * as THREE from './node_modules/three/build/three.module.js';
import { PhotoShader } from './photo-shader.mjs';

// Four independent fields. Keep the lattice fixed between frames, resizes and exports.
function noiseTexture() {
  const pixels = new Uint8Array(256 * 256 * 4);
  let seed = 719;
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels[i] = seed >>> 24;
  }
  const texture = new THREE.DataTexture(pixels, 256, 256);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const fragmentShader = `
uniform sampler2D photo, lattice;
uniform vec2 center, loopPhase, wind;
uniform float aspect, radius, reach, amount, smoke, motion, variation;
varying vec2 uvImage;

// Local units measure distance in radii from the bridge of the nose, with +Y up.
vec2 scaleUV;
float mip;
vec4 sampleAt(vec2 p, float blur) {
  return textureLod(photo, center + p * scaleUV, max(0., mip + log2(blur)));
}
vec3 pigment(vec2 p, float blur) { return sampleAt(p,blur).rgb; }
float luma(vec3 c) { return dot(c,vec3(.2126,.7152,.0722)); }
float sq(float x) { return x*x; }
vec4 noiseAt(vec2 p) {
  vec2 f=fract(p);
  vec2 uv=floor(p)+f*f*(3.-2.*f);
  return texture2D(lattice,(uv+.5)/256.)*2.-1.;
}
const mat2 octave=mat2(1.72,1.14,-1.14,1.72);
vec4 grain(vec2 p) {
  vec4 n=noiseAt(p);
  p=octave*p;
  n+=.54*noiseAt(p);
  p=octave*p;
  n+=.28*noiseAt(p)+.15*noiseAt(octave*p);
  return n;
}

// Backtrace an entrained sheet of smoke through a rotating pocket of air.
// Rotation falls away towards the rim, stretching the pigment into filaments.
vec2 eddy(vec2 p, vec2 origin, float size, float spin) {
  vec2 d=p-origin;
  float angle=spin*exp(-dot(d,d)/(size*size));
  float s=sin(angle),c=cos(angle);
  return origin+mat2(c,s,-s,c)*d;
}
float plume(vec2 q, vec2 orbit, float depth) {
  vec2 p=q;
  vec2 salt=vec2(depth*2.17+variation*12.41,variation*6.28);
  // A traveling wave lifts the finer folds. Each layer lags the one in front.
  float phase=3.3*q.y+depth*1.6;
  float c=cos(phase),s=sin(phase);
  vec2 gust=mat2(c,-s,s,c)*orbit;
  p.x+=depth*(.34+.15*sin(q.y*5.2))*(1.-smoothstep(.62,1.62,q.y))-.11+gust.x*.075;
  p.y+=gust.y*.083;
  p+=.007*grain(q*32.+salt).xy;
  p+=.032*grain(q*8.-gust*.48+salt).zw;
  p=eddy(p,vec2(.22,1.68)+orbit*.11,.16,2.4);
  p=eddy(p,vec2(-.28,1.22)+orbit.yx*.075,.26,-2.6);
  p=eddy(p,vec2(.32,.76)-orbit*.062,.19,2.9);
  p=eddy(p,vec2(-.36,.51)+orbit.yx*.084,.26,-2.35);
  p+=.19*grain(p*2.32+orbit*.42+salt).xy;
  vec4 folds=grain(p*vec2(5.,2.3)-gust.yx*.56+salt);
  float across=p.x+.105*folds.x+.07*sin(p.y*6.+depth);
  float width=.41-.114*clamp(p.y,0.,2.);
  float t=across/width;
  float veil=exp(-t*t*1.65);
  float edge=exp(-sq((abs(t)-.68)*7.));
  float filament=exp(-sq((t+.11*folds.y)*15.));
  float dye=smoothstep(-.7,.95,folds.z+.33*folds.w);
  float density=veil*(.075+.49*dye)+(.52*edge+.31*filament)*(.16+.84*dye);
  return density*smoothstep(-.24,.34,q.y)*(1.-smoothstep(.36,2.26,q.y));
}

void main() {
  vec4 original=texture2D(photo,uvImage);
  scaleUV=radius/vec2(max(1.,aspect),max(1.,1./aspect));
  vec2 p=(uvImage-center)/scaleUV;
  float extent=length(p);
  if (amount==0.) {
    gl_FragColor=original;
    return;
  }
  mip=log2(max(1.,scaleUV.x*float(textureSize(photo,0).x)));
  vec2 orbit=loopPhase*motion;
  vec2 offset=variation*vec2(31.7,79.1);
  vec2 side=vec2(wind.y,-wind.x);
  vec2 local=p-vec2(.055,.29);
  vec2 q=vec2(dot(local,side),dot(local,wind)/reach);
  q.x+=smoothstep(.58,2.,q.y)*(.75*q.x-.08);
  float mist=0.;
  if (abs(q.x)<1.45 && q.y>-.24 && q.y<2.32) {
    mist=plume(q,orbit,0.)+.82*plume(q,orbit.yx,1.);
    mist*=1.-smoothstep(.95,1.45,abs(q.x));
  }

  // A trace of soot sheds from the other side of the break.
  float direction=wind.x<0. ? -1. : 1.;
  vec2 wake=vec2(-p.y-.19,-direction*p.x-.23);
  wake.x-=.82*sq(wake.y);
  if (abs(wake.x)<1. && wake.y>-.24 && wake.y<1.44) {
    mist+=.36*smoothstep(0.,.5,abs(wind.x))*plume(wake*vec2(1.23,1.49),-orbit,0.)
      *(1.-smoothstep(.64,1.,abs(wake.x)))*(1.-smoothstep(1.,1.44,wake.y));
  }

  if (extent>1.75 && mist==0.) {
    gl_FragColor=original;
    return;
  }

  vec4 dry=grain(p*84.+offset);
  vec4 grit=grain(p*22.+offset+dry.xy*.15);
  vec4 flow=grain(p*5.3+offset+orbit*.17+grit.xy*.16);
  vec4 wash=grain(p*2.66+offset+flow.zw*.23+orbit.yx*.12);
  // Follow the rising, torn edge across the eyes. Leave the mouth and jaw intact.
  float slope=wind.x*.51;
  float cut=p.y+.19-p.x*slope-.07*p.x*p.x;
  cut+=.094*exp(-sq((p.x*direction-.43)*4.))*abs(wind.x);
  vec2 stroke=vec2(p.x,cut+wash.z*.036+flow.y*.03+dry.x*.008);
  float brush=grain(stroke*vec2(4.,35.)+offset).y;
  float ragged=.046*flow.x+.019*grit.y+.008*dry.y+.039*brush;
  float edge=cut+ragged+.03*wash.x;
  float shape=length((p-vec2(.04,.34))*vec2(.97,1.16));
  float lift=smoothstep(-.155,.175,edge)*(1.-smoothstep(.76,1.08,shape+ragged));

  // Reconstruct the gap from the surroundings instead of filling it with a matte.
  vec4 left=sampleAt(vec2(-1.24,.6),.22), right=sampleAt(vec2(1.24,.6),.22);
  vec4 sky=sampleAt(vec2(0.,1.38),.28);
  vec4 ground=mix(mix(left,right,smoothstep(-1.,1.,p.x)),sky,smoothstep(.15,1.4,p.y));
  float lightGround=smoothstep(.24,.73,luma(ground.rgb));
  vec3 high=pigment(vec2(.35,.42),.17);
  vec3 low=pigment(vec2(-.45,.21),.15);
  vec3 pearl=mix(high*vec3(1.02,1.,1.13),vec3(.77,.77,.84),.4);
  vec3 blue=mix(low*.57,vec3(.069,.19,.24),.66);

  // Large wet deposits break up into porous pigment, then into dry flecks.
  vec2 drift=.097*wash.xy+.053*flow.xy+.018*grit.xy+.007*dry.xy;
  vec2 torn=p+drift;
  float body=length(vec2((torn.x-.09)*1.15,(torn.y-.29-slope*torn.x*.4)*1.65));
  float cloud=(1.-smoothstep(.52,1.09,body))*smoothstep(-.18,.18,edge);
  float pores=smoothstep(.34,1.17,grit.w+.13*dry.x+.31*flow.w);
  float holes=smoothstep(.38,1.03,flow.z+.35*grit.z+.25*wash.y);
  float fracture=smoothstep(.27,.91,p.y+.34*abs(p.x)+.18*wash.x);
  float deposit=clamp(1.+.09*flow.y+.06*grit.z-.44*pores-.84*holes*fracture,0.,1.);
  float shade=smoothstep(.07,.58,cut+.155*wash.z+.12*flow.w+.045*grit.x+.05*brush);
  shade*=1.-smoothstep(.43,.88,body+.14*wash.x)*.64;
  vec3 carried=pigment(torn-vec2(.08,.05),.052);
  vec3 paint=mix(blue,mix(pearl,carried,.31),shade);
  paint*=.95+.16*wash.x+.065*flow.z+.05*grit.z+.026*dry.x;
  paint=mix(paint,carried*.64,clamp(.13*brush+.15*grit.x,0.,.4));
  vec3 base=mix(original.rgb,ground.rgb,lift);
  float paintAlpha=cloud*deposit;
  base=mix(base,paint,paintAlpha);
  // Color lifted from the wet lip of the stroke runs into the shadow.
  float lip=exp(-sq((edge-.01)*7.))*(1.-smoothstep(.64,1.12,abs(p.x)));
  vec3 wet=pigment(vec2(p.x-.18*brush, p.x*slope-.32+.028*brush),.034);
  base=mix(base,wet*vec3(.68,.85,.93),lip*(.22+.17*brush));

  // A few isolated grains carried beyond the edge, still tied to the source palette.
  float scatter=(1.-smoothstep(1.38,1.75,extent))*(1.-smoothstep(.65,1.62,body))*smoothstep(-.21,.14,edge);
  float dust=smoothstep(1.07,1.58,dry.w+.44*grit.y+.31*flow.z)*scatter;
  float vein=exp(-sq((edge-.13-.09*flow.z)*15.))*smoothstep(.16,.63,p.x*direction)*(1.-smoothstep(.63,1.08,p.x*direction));
  mist+=vein*(.18+.12*flow.w);
  vec3 vapour=mix(pearl,vec3(.45,.7,.81),.45);
  vapour=mix(vapour,blue,lightGround);
  float alpha=clamp(smoke*mist*(1.+dry.z*.12)+dust*.37,0.,.95);
  base=mix(base,vapour,alpha);
  float opacity=original.a*mix(1.,ground.a,lift);
  opacity=mix(opacity,max(opacity,textureLod(photo,center,0.).a),max(paintAlpha,alpha));
  // Feather out under the nose while leaving room for the side wisp.
  float coverage=max(smoothstep(-.45,-.29,p.y),smoothstep(.34,.76,abs(p.x)));
  gl_FragColor=mix(original,vec4(base,opacity),amount*coverage);
}`;

export class SmokyDissolution extends PhotoShader {
  constructor() {
    super(fragmentShader, {
      lattice: { value: noiseTexture() }, center: { value: new THREE.Vector2() },
      wind: { value: new THREE.Vector2() }, radius: {value:0}, reach: {value:0},
      amount: {value:0}, smoke: {value:0}, variation: {value:0}
    }, true);
  }

  configure(uniforms, options) {
    uniforms.center.value.set(options.x,options.y);
    const angle=options.angle*Math.PI/180;
    uniforms.wind.value.set(Math.sin(angle),Math.cos(angle));
    for (const key of ['radius','reach','amount','smoke','variation']) uniforms[key].value=options[key];
  }
}
