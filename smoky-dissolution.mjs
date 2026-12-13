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

// Both lookups are nearest-neighbour. Only the settings table changes when a
// slider moves. No mask rebuilds or extra rendering passes per area are needed.
function updateTexture(uniform, field, type) {
  let texture = uniform.value;
  if (!texture || texture.image.data !== field.data) {
    texture?.dispose();
    texture = new THREE.DataTexture(field.data, field.width, field.height, THREE.RGBAFormat, type);
    uniform.value = texture;
  }
  if (texture.userData.version !== field.version) {
    texture.userData.version = field.version;
    texture.needsUpdate = true;
  }
}

const fragmentShader = `
uniform sampler2D photo, lattice, mask, settings;
uniform vec2 loopPhase;
uniform float aspect;
varying vec2 uvImage;

vec4 brush(vec2 uv) {
  return textureLod(mask, vec2(uv.x,1.-uv.y),0.);
}
int owner(vec4 mark) {
  ivec2 bytes=ivec2(round(mark.rg*255.));
  return bytes.x+256*bytes.y;
}
float sq(float x) { return x*x; }
vec4 noiseAt(vec2 p) {
  vec2 f=fract(p);
  return textureLod(lattice,(floor(p)+f*f*(3.-2.*f)+.5)/256.,0.)*2.-1.;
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

// A staggered field of eddies with different radii and circulation. The rotation
// falls to zero at each rim, so the curls join continuously across a long stroke.
vec2 curl(vec2 p,vec2 gust) {
  vec4 n=noiseAt(floor(p));
  vec2 pivot=.5+.1*n.xy+.045*gust;
  vec2 d=fract(p)-pivot;
  float falloff=max(0.,1.-dot(d,d)/(.166+.028*n.w));
  float turn=(n.z<0. ? -1.:1.)*(3.2+1.4*n.x+gust.x)*sq(falloff);
  float s=sin(turn),c=cos(turn);
  return floor(p)+pivot+mat2(c,s,-s,c)*d;
}

// Draw pigment from the untouched photo, fading back to local color whenever
// the trace reaches the brush boundary, a transparent pixel or a different area.
vec3 pickup(vec2 uv,int id,vec3 fallback,float level) {
  vec4 mark=brush(uv);
  if (owner(mark)!=id) return fallback;
  float weight=1.-smoothstep(.68,1.,length(mark.ba*2.-1.));
  vec4 pixel=textureLod(photo,uv,level);
  return mix(fallback,pixel.rgb,weight*pixel.a);
}

void main() {
  vec4 original=texture2D(photo,uvImage);
  vec4 mark=brush(uvImage);
  int id=owner(mark);
  if (id==0 || original.a==0.) {
    gl_FragColor=original;
    return;
  }

  // Three texels per stroke. No other stroke contributes to this pixel.
  ivec2 slot=ivec2((id%256)*3,id/256);
  vec4 area=texelFetch(settings,slot,0);
  vec4 style=texelFetch(settings,slot+ivec2(1,0),0);
  vec4 timing=texelFetch(settings,slot+ivec2(2,0),0);
  vec2 wind=style.xy, side=vec2(wind.y,-wind.x);
  float width=style.z, reach=style.w;
  float density=timing.x, amount=timing.y;
  float phase=timing.w<0. ? -timing.w-1. : atan(loopPhase.y,loopPhase.x)+timing.w;
  vec2 orbit=vec2(cos(phase),sin(phase))*timing.z;
  vec2 scaleUV=area.z/vec2(max(1.,aspect),max(1.,1./aspect));
  vec2 p=(uvImage-area.xy)/scaleUV;
  vec2 q=vec2(dot(p,side),dot(p,wind));
  vec2 salt=mod(area.w*vec2(3.731,7.997),251.);
  vec4 patchNoise=grain(q*vec2(1.72,1.31)+salt);
  float r=length(mark.ba*2.-1.);
  float feather=1.-smoothstep(.43+.18*patchNoise.w,1.,r);

  // Follow the wind through thick rolling billows and fine stretched filaments.
  // phase is periodic so both moving and frozen areas can share one looping clip.
  float wave=phase-q.y*3.1+patchNoise.x*.25;
  vec2 gust=vec2(cos(wave),sin(wave))*timing.z;
  vec2 f=q/vec2(width,.46+.64*reach)+salt;
  vec4 dry=grain(p*73.+salt);
  vec4 grit=grain(f*21.+dry.xy*.2);
  vec2 g=f+.12*gust+.058*grain(f*4.7+gust*.47).zw;
  g=curl(g,orbit);
  g=curl(g*2.31+.7,gust)/2.31;
  vec4 flow=grain(g*2.03+gust*.29);
  vec2 sheet=g+.14*flow.xy+.012*grit.xy;
  vec4 folds=grain(sheet*vec2(4.35,1.46)+orbit*.33);
  float depth=smoothstep(-.64,.84,patchNoise.y+.33*flow.z+.17*folds.y);
  float veil=smoothstep(-.47,.75,folds.z+.51*flow.w);
  float ridge=exp(-sq((folds.x+.19*flow.x)*mix(2.6,10.,depth)));
  float hair=exp(-sq((folds.w-.27*flow.y)*15.));
  // A softer, deeper layer travels more slowly. Uneven deposits break up
  // high-contrast ridges before they can turn into hard, repeating outlines.
  vec2 broad=q/vec2(width*1.5,.8+reach)+salt.yx;
  vec2 curlBack=curl(broad+orbit*.1+patchNoise.zw*.12,-gust.yx);
  vec4 haze=grain(curlBack*vec2(3.5,2.1)+flow.xy*.18+orbit*.22);
  float diffused=smoothstep(-.66,.86,haze.w+.34*haze.y);
  float vapor=(.12+.88*depth)*(.09+.51*veil+.32*ridge+.17*hair)+.32*diffused;
  float dye=1.-exp(-density*vapor*1.94);

  // Backtrace several depths into the source. Light and shade arrive in
  // different folds of the same wisp, instead of a uniformly tinted overlay.
  float blur=max(0.,log2(scaleUV.x*float(textureSize(photo,0).x)*.065));
  float bend=.18*flow.x+.11*folds.y+.033*grit.x;
  float travel=reach*(.64+.18*depth+.11*folds.z+.11*gust.y);
  vec2 pull=(side*bend*width-wind*travel)*scaleUV;
  vec3 wash=pickup(uvImage,id,original.rgb,blur);
  vec3 closePigment=pickup(uvImage+pull*.24,id,wash,blur);
  vec3 pigment=pickup(uvImage+pull*.58,id,closePigment,blur);
  vec3 trail=pickup(uvImage+pull,id,pigment,blur+.5);
  vec3 distant=pickup(uvImage+pull*1.55,id,trail,blur+.5);
  vec3 diffuse=pickup(uvImage-wind*reach*1.07*scaleUV,id,wash,blur+1.16);
  vec3 wake=pickup(uvImage-pull*.46,id,wash,blur+.6);
  vec3 shade=pickup(uvImage-pull*.9,id,wake,blur+.6);

  // A broken edge releases dense pigment first, then small airborne grains.
  float holes=smoothstep(.29,1.2,grit.w+.19*dry.x+.39*flow.z);
  float tear=smoothstep(.39,1.,flow.w+.33*grit.x-.2*dry.y);
  float erosion=clamp(.74+.33*patchNoise.z+.18*flow.z+.28*holes,0.,1.);
  vec3 ground=mix(wake,shade,.46+.24*flow.y);
  vec3 base=mix(original.rgb,ground,erosion);
  vec3 soft=mix(mix(wash,closePigment,.55),pigment,.26+.29*veil);
  float deposit=clamp(.92+.21*flow.y+.045*grit.z-.48*holes-.52*tear,0.,1.);
  soft*=.81+.15*patchNoise.x+.105*flow.z+.096*grit.z+.039*dry.x;
  base=mix(base,soft,deposit);
  vec3 ink=mix(mix(closePigment,pigment,.56),mix(trail,distant,.48),.63+.25*veil);
  ink=mix(ink,diffuse,.12+.22*diffused);
  ink=ink*(1.11+.07*dry.z+.12*ridge)+.09*veil*(1.-ink);
  float glint=(.061*ridge+.039*hair)*(.32+.65*diffused);
  ink+=(1.-ink)*glint;
  vec3 color=mix(base,ink,dye*(1.-.35*holes));
  float glimmer=smoothstep(.06,.89,haze.z+.31*patchNoise.z)*diffused;
  color=mix(color,mix(distant,closePigment,.46),glimmer*.36*min(1.,density));
  float dust=smoothstep(1.09,1.62,dry.w+.47*grit.y+.31*flow.z);
  color=mix(color,ink*1.38,dust*.42);
  gl_FragColor=vec4(mix(original.rgb,color,amount*feather),original.a);
}`;

export class SmokyDissolution extends PhotoShader {
  constructor() {
    super(fragmentShader, {
      lattice: {value:noiseTexture()}, mask: {value:null}, settings: {value:null}
    }, true);
  }

  configure(uniforms, areas) {
    updateTexture(uniforms.mask, areas.mask, THREE.UnsignedByteType);
    updateTexture(uniforms.settings, areas.table, THREE.FloatType);
  }
}
