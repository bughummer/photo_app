import { CAPACITY } from './time-effects.mjs';

// All frame textures (including intermediate targets) use top-left UVs.
// Only the final draw to the visible canvas inverts Y.
const header = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
uniform sampler2DArray frames;
uniform sampler2D field;
uniform int slots[${CAPACITY}], count, mode;
uniform float ages[${CAPACITY}], now, span, strength, threshold, angle;
uniform vec2 resolution;
vec3 frame(vec2 p, int i) {
  return textureLod(frames, vec3(p, float(slots[clamp(i,0,count-1)])), 0.).rgb;
}
vec3 photo(vec2 p, float fraction) {
  return frame(p, int(clamp(fraction,0.,1.) * float(count-1) + .5));
}
float lum(vec3 rgb) { return dot(rgb, vec3(.2126,.7152,.0722)); }
float delta(vec3 a, vec3 b) { return length(a-b)*.57735; }
float moving(vec3 a, vec3 b) {
  return smoothstep(threshold, threshold+.12, delta(a,b));
}
float hash(vec2 p) {
  vec3 q = fract(p.xyx * vec3(.1031,.103,.0973));
  q += dot(q,q.yxz+33.33);
  return fract((q.x+q.y)*q.z);
}
vec2 turn(vec2 p, float a) {
  float s=sin(a), c=cos(a);
  return mat2(c,s,-s,c)*p;
}
vec2 direction() {return vec2(cos(angle),sin(angle));}
`;

export const screen = `#version 300 es
out vec2 screenUV;
void main(){
  screenUV = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(screenUV*2.-1.,0.,1.);
}`;
const fragment = header + `
in vec2 screenUV;
out vec4 result;
vec2 imageUV() {return vec2(screenUV.x,1.-screenUV.y);}
`;

// A component-wise temporal median gives the stationary plate. It's robust to
// passing objects and uses the same seven samples for all the motion effects.
const median = `
vec3 medianAt(vec2 p) {
  vec3 v[7];
  for (int i=0; i<7; i++) {
    vec3 value = photo(p,float(i)/6.);
    for (int j=0; j<i; j++) {
      vec3 prior=v[j];
      v[j]=min(prior,value);
      value=max(prior,value);
    }
    v[i]=value;
  }
  return v[3];
}
`;

export const background = fragment + median + `
uniform bool terrain;
void main() {
  vec2 p=screenUV;
  vec3 base=medianAt(p);
  float activity=0.;
  if(terrain){
    // Integrate the variation of consecutive frames and the displacement
    // from the stationary plate. Recent motion makes a higher ridge.
    vec3 last=frame(p,0);
    float sum=0., weights=0.;
    for(int i=1;i<count;i++){
      vec3 old=frame(p,i);
      float weight=1.-.77*ages[i]/span;
      sum+=weight*max(0.,delta(last,old)-threshold*.37);
      weights+=weight;
      last=old;
    }
    float present=max(0.,delta(frame(p,0),base)-threshold);
    activity=1.-exp(-9.*sum/max(1.,weights)-1.5*present);
  }
  result=vec4(base,activity);
}`;

export const exposure = fragment + median + `
uniform float fade;
void main(){
  vec2 p=imageUV();
  vec3 current=frame(p,0), color=current;
  if (mode==3) color=medianAt(p);
  else {
    vec3 total=vec3(0.);
    float weights=0.;
    for(int i=0;i<count;i++){
      vec3 sampleRGB=frame(p,i);
      float w=exp(-4.*fade*ages[i]/span);
      if(mode==1) color=max(color,mix(current,sampleRGB,w));
      else if(mode==2) {
        // Add only the excess light over the current frame.
        total+=w*max(vec3(0.),sampleRGB-current);
      } else {
        if(mode==4) w*=.09+smoothstep(.015,.26,delta(current,sampleRGB));
        total+=w*sampleRGB*sampleRGB;
        weights+=w;
      }
    }
    if(mode==2) color=1.-(1.-current)*exp(-total*.72);
    if(mode==0 || mode==4) color=sqrt(total/max(.0001,weights));
  }
  result=vec4(mix(current,color,strength),1.);
}`;

export const fractal = fragment + `
uniform vec2 center;
uniform float spread, twist, levels;
vec2 fold(vec2 p, float seed){
  // The middle of each copy stays legible. Its perimeter winds back
  // around a pair of vortices and runs into the next smaller curl.
  vec2 d=p-vec2(.175,-.19);
  p+=turn(d,twist*5.7*exp(-18.*dot(d,d)))-d;
  d=p-vec2(.22,.26);
  p+=turn(d,-twist*6.3*exp(-16.*dot(d,d)))-d;
  float scale=1.;
  for(int j=0;j<4;j++){
    p.y+=.044*twist*sin(p.x*8.*scale+seed)*cos(p.y*4.*scale)/scale;
    p.x+=.045*twist*sin(p.y*8.*scale-seed)/scale;
    scale*=2.35;
  }
  return p;
}
vec3 palette(float l,vec3 source){
  if(mode==0) return source;
  vec3 hot=mode==1 ? vec3(1.,.27,.04) : vec3(.13,.86,1.);
  vec3 cold=mode==1 ? vec3(.32,.006,.045) : vec3(.18,.05,.46);
  return mix(cold,hot,smoothstep(.01,.73,l))+smoothstep(.6,1.,l)*.52;
}
void main(){
  vec2 uv=imageUV();
  vec3 current=frame(uv,0), color=current;
  vec3 plate=texture(field,uv).rgb;
  float keep=moving(current,plate);
  vec2 aspect=resolution/min(resolution.x,resolution.y);
  vec2 axis=direction(), side=vec2(-axis.y,axis.x);
  vec2 local=(uv-center)*aspect;
  vec2 q=vec2(dot(local,axis),dot(local,side));
  float reach=.14+.47*spread;
  // Two arms of a spiral, each recursively scaled and rotated. Sample a
  // different earlier instant in each lobe and interpolate within the folds.
  for(int arm=0;arm<2;arm++){
    float signY=arm==0 ? 1. : -1.;
    float scale=arm==0 ? 1. : .72;
    vec2 anchor=vec2(0.,arm==0 ? .045 : -.135);
    float rotation=0.;
    for(int i=1; i<=8; i++){
      if(float(i)>levels || count<2) break;
      float f=float(i)/levels;
      anchor+=turn(vec2(.46*reach*scale,0.),rotation);
      scale*=.72;
      rotation+=twist*.81*signY;
      vec2 r=turn(q-anchor,-rotation*.8)/scale;
      if(dot(r,r)>.52) continue;
      vec2 folded=mix(r,fold(r,now*.56+float(i)*1.31+signY),smoothstep(.01,.19,abs(r.x)));
      vec2 sampleUV=center+(axis*folded.x+side*folded.y)/aspect;
      float delay=clamp(.08+f*.82+.06*sin(folded.y*11.+folded.x*7.),0.,1.);
      float index=delay*float(count-1);
      vec3 old=mix(frame(sampleUV,int(index)),frame(sampleUV,int(index)+1),fract(index));
      vec3 bg=textureLod(field,sampleUV,0.).rgb;
      float motion=moving(old,bg);
      float window=1.-smoothstep(.28,.56,length(r));
      float band=folded.x+.051*sin(folded.y*16.+float(i));
      float yarn=exp(-abs(band)*9.);
      float vein=band*69.+sin(folded.y*24.+now*.55);
      float glint=pow(.5+.5*sin(vein),7.)*(1.-smoothstep(.75,3.,fwidth(vein)));
      float edge=abs(lum(old)-lum(photo(sampleUV+vec2(.008,.003),delay)));
      float mask=max(.9*motion,yarn*(.88+.34*glint))*window;
      vec3 ink=palette(lum(old),old)*(.86+.23*sin(vein*.35));
      ink+=(ink+.17)*(.72*glint+edge*.75);
      color=mix(color,ink,clamp(mask,0.,1.)*(1.-.16*f));
    }
  }
  result=vec4(mix(current,color,strength*(1.-.89*keep)),1.);
}`;

export const decayBase = fragment + `
uniform float erosion;
void main(){
  vec2 p=imageUV();
  vec3 current=frame(p,0), bg=texture(field,p).rgb;
  float edge=dot(p-.5,direction());
  float breakup=hash(floor(p*resolution*.56));
  float amount=smoothstep(.24,1.,erosion+edge*.64+breakup*.48-.18);
  result=vec4(mix(current,bg,moving(current,bg)*amount*erosion),1.);
}`;

export const decayParticles = header + `
uniform vec2 grid;
uniform float drift, scatter, size, erosion;
out vec4 tint;
void main(){
  int layer=gl_InstanceID;
  vec2 cell=vec2(gl_VertexID%int(grid.x),gl_VertexID/int(grid.x));
  vec2 key=cell+51.*fract(floor((now-ages[layer])*24.+.5)*vec2(.21,.67));
  vec2 rnd=vec2(hash(key),hash(key+73.7));
  vec2 p=(cell+rnd)/grid;
  vec3 ink=frame(p,layer);
  float mask=moving(ink,textureLod(field,p,0.).rgb);
  float age=ages[layer]/span;
  vec2 axis=direction(), side=vec2(-axis.y,axis.x);
  float a=hash(key+45.2)*6.283185;
  vec2 d=axis*age*drift*(.27+.66*rnd.x);
  d+=side*scatter*age*(.60*(rnd.y-.5)+.13*sin(14.*dot(p,axis)+age*4.));
  d+=vec2(cos(a),sin(a))*scatter*age*age*.22;
  vec2 pos=p+d*min(resolution.x,resolution.y)/resolution;
  float alpha=mask*pow(max(0.,1.-age),.91);
  alpha*=layer==0 ? erosion*.4 : min(.95,16./float(count));
  gl_Position=vec4(pos.x*2.-1.,1.-pos.y*2.,0.,1.);
  gl_PointSize=max(1.,size*(.5+1.55*hash(key+2.4))*(1.-age*.58));
  tint=vec4(ink*(.75+.75*rnd.x)+.06*pow(rnd.x,6.),alpha);
  if(alpha<.006) gl_Position.x=3.;
}`;

export const speck = `#version 300 es
precision highp float;
in vec4 tint;
out vec4 result;
void main(){
  float d=length(gl_PointCoord-.5);
  if(d>.5) discard;
  result=vec4(tint.rgb,tint.a*(1.-smoothstep(.29,.50,d)));
}`;

export const paint = fragment + `
uniform sampler2D brush;
uniform float bristle, impasto;

// Find a paint dab in a staggered, rotated lattice. Sample the same
// moment across each dab, with smaller streaks inside the footprint.
vec4 dab(vec2 uv, float lengthPx, float direction, float delay, float painted){
  vec2 px=uv*resolution;
  vec2 unit=vec2(lengthPx,.26*lengthPx);
  vec2 location=turn(px,direction)/unit;
  vec2 home=floor(location);
  float best=-1.;
  vec2 center=px, q=vec2(0.);
  float seed=0.;
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec2 cell=home+vec2(i,j);
    float h=hash(cell);
    vec2 point=cell+.18+.64*vec2(h,hash(cell+94.));
    vec2 r=turn((location-point)*unit,(h-.5)*.42)/unit;
    r.y+=.09*sin(4.*r.x+h*14.);
    float shape=1.-dot(r,r)+.07*sin(r.y*26.+h*7.);
    if(shape>best){
      best=shape;
      center=turn(point*unit,-direction);
      q=r;
      seed=h;
    }
  }
  float t=mix(.96*pow(seed,1.65),delay,painted);
  vec2 coord=clamp(mix(center,px,.45)/resolution,0.,1.);
  vec3 color=mix(photo(coord,t),photo(uv,t),.47);
  float hairs=sin(q.y*min(36.,lengthPx*.38)+seed*12.+q.x*1.9);
  float grain=hash(floor(px));
  float ridge=smoothstep(.04,.22,q.y)*(1.-smoothstep(.24,.36,q.y));
  float highlight=pow(.5+.5*hairs,5.)*(.16+ridge*.22);
  float shadow=smoothstep(.06,.5,abs(q.y));
  float slope=clamp(q.y*.18+.05*q.x,-.14,.14);
  color+=impasto*((highlight*.7-.026-slope-.14*shadow)*(color+.22)+.065*(grain-.5));
  return vec4(color,best);
}
void main(){
  vec2 uv=imageUV();
  vec3 current=frame(uv,0);
  vec4 stroke=texture(brush,uv);
  float delay=stroke.r;
  float width=max(7.,min(resolution.x,resolution.y)*(.043+.23*bristle));
  float slant=.52+.06*sin(uv.y*3.+uv.x*2.);
  vec4 broad=dab(uv,width,slant,delay,stroke.a);
  vec4 detail=dab(uv,width*.39,-.32,delay,stroke.a);
  vec3 color=mix(broad.rgb,detail.rgb,.14+.57*smoothstep(.2,.52,1.-broad.a));
  float coverage=mode==1 ? stroke.a : 1.;
  result=vec4(mix(current,color,strength*coverage),1.);
}`;

// World coordinates use Y up. Keep orbit, projection and zoom identical
// between the surface, the time cloud and the reconstructed landmarks.
const camera = `
uniform float yaw, pitch, zoom;
vec4 project(vec3 p){
  p.xz=turn(p.xz,-yaw);
  p.yz=turn(p.yz,-pitch);
  float w=max(.18,1.-p.z*.16);
  return vec4(p.xy*zoom*min(resolution.x,resolution.y)/resolution,-p.z*.09,w);
}
`;

// Sample a smoothed relief map once per vertex instead of tracing a ray
// through the whole frame stack for every output pixel.
export const terrainVertex = header + camera + `
uniform vec2 grid;
uniform float relief, smoothing;
out vec3 world;
out vec2 coord;
out float activity;
void main(){
  vec2 p=vec2(float(gl_VertexID/2),float(gl_InstanceID+gl_VertexID%2))/(grid-1.);
  coord=p;
  vec2 d=vec2(.009*smoothing)*min(resolution.x,resolution.y)/resolution;
  float value=0.;
  for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){
    vec2 offset=vec2(x,y);
    float weight=float((3-abs(x))*(3-abs(y)));
    value+=textureLod(field,p+offset*d,0.).a*weight;
  }
  activity=value/81.;
  vec2 plane=(p-.5)*vec2(1.,-1.)*resolution/min(resolution.x,resolution.y);
  float height=activity*.74+.03*lum(frame(p,0));
  world=vec3(plane*1.68,(height-.16)*relief*1.27);
  gl_Position=project(world);
}`;

export const terrainColor = header + `
uniform float lines;
in vec3 world;
in vec2 coord;
in float activity;
out vec4 result;
void main(){
  vec3 normal=normalize(cross(dFdx(world),dFdy(world)));
  float shade=.42+.8*max(0.,dot(normal,normalize(vec3(-.5,.45,.82))));
  vec3 image=frame(coord,0);
  float amount=smoothstep(.015,.70,activity);
  vec3 low=vec3(.023,.067,.135)+.28*image;
  vec3 high=mix(vec3(.63,.038,.07),vec3(1.,.57,.21),smoothstep(.35,.95,activity));
  if(mode==2) high=mix(vec3(.04,.47,.68),vec3(.79,1.,1.),activity);
  vec3 color=mix(low,high,amount)*shade;
  if(mode==1) color=image*shade;
  else color=mix(color,color*(.54+lum(image))+.18*image,.74);
  float level=(world.z+world.y*.32+world.x*.06)*lines;
  float edge=abs(fract(level+.5)-.5);
  float pixel=max(.0001,fwidth(level));
  float line=(1.-smoothstep(.04,.04+pixel*.92,edge))*(1.-smoothstep(.4,1.2,pixel));
  if(lines>0.) color=mix(color,mix(vec3(.45,.83,1.),vec3(1.,.91,.74),amount),.64*line);
  result=vec4(color,1.);
}`;

// The same vertex outputs are captured by transform feedback for PLY.
// A landmark records its first and last observation in a registered camera.
export const cloudVertex = header + camera + `
layout(location=0) in vec4 positionFirst;
layout(location=1) in vec4 colorLast;
uniform vec2 grid;
uniform bool reconstructed;
uniform float depth, slice, thickness, size, backdrop;
out vec4 vertexTime;
out vec4 tint;
void main(){
  float stamp, alpha;
  vec3 position, rgb;
  float end=now-span*(1.-slice);
  float start=max(0.,end-span*thickness);
  if(reconstructed){
    position=positionFirst.xyz;
    stamp=positionFirst.a;
    rgb=colorLast.rgb;
    alpha=positionFirst.a<=end && colorLast.a>=start && end>=0. ? .94 : 0.;
  }else{
    int layer=count-1-gl_InstanceID;
    vec2 index=vec2(gl_VertexID%int(grid.x),gl_VertexID/int(grid.x));
    vec2 jitter=vec2(hash(index+float(layer)), hash(index+79.+float(layer)))-.5;
    vec2 p=(index+.5+.78*jitter)/grid;
    vec3 base=textureLod(field,p,0.).rgb;
    rgb=frame(p,layer);
    float motion=moving(rgb,base);
    float age=ages[layer]/span;
    stamp=now-ages[layer];
    float scene=0.;
    if(layer==count-1) scene=backdrop*(.2+lum(base));
    else if(min(p.x,1.-p.x)<.012 || p.y>.98) scene=backdrop*.21;
    alpha=max(scene,motion*(.98-.31*age));
    // Snap narrow cuts to the nearest available pose, even at the start.
    float maxAge=ages[count-1];
    float cut=(1.-slice)*maxAge;
    float halfStep=.501*maxAge/float(max(1,count-1));
    if(ages[layer]<cut-halfStep || ages[layer]>cut+max(halfStep,thickness*maxAge)) alpha=0.;
    vec2 plane=(p-.5)*vec2(1.,-1.)*resolution/min(resolution.x,resolution.y);
    position=vec3(plane*1.49,(.5-age)*depth*1.2);
  }
  float t=clamp(1.-(now-stamp)/span,0.,1.);
  vec3 gradient=mix(vec3(.04,.68,1.), vec3(1.,.81,.31),smoothstep(0.,.7,t));
  gradient=mix(gradient,vec3(1.,.16,.055),smoothstep(.64,1.,t));
  if(mode==0) rgb=gradient*(.38+1.18*lum(rgb))+.12*rgb;
  vertexTime=vec4(position,stamp);
  tint=vec4(rgb,alpha);
  gl_Position=project(position);
  gl_PointSize=max(1.,size*zoom/gl_Position.w);
  if(alpha<.01) gl_Position.x=4.*gl_Position.w;
}`;
