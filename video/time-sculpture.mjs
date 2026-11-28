import * as THREE from '../node_modules/three/build/three.module.js';
import { TemporalTextureManager } from './temporal-engine.mjs';

export function sculptureSampling(width, height, duration) {
  const scale = Math.min(1, 192 / Math.max(width, height));
  return { width: Math.max(2, Math.round(width * scale)), height: Math.max(2, Math.round(height * scale)),
    start: 0, end: duration, count: Math.min(192, Math.max(2, Math.ceil(duration * 24) + 1)) };
}

export const sculptureDefaults = Object.freeze({
  shape: 'spiral', finish:'source', lean:0, studio:false, before: .7, after: .35, fade: .55, interpolate: true, loop: false,
  spread: .7, density: .65, shading: .65, saturation: 1, motion: .2, keyEnabled: false, key: '#00ff00',
  glass: .18, iridescence: .18, refraction: .45, glow: .35, grain: .12, camera: 'three-quarter',
  floor: true, shadow: .65, transition: 'none'
});

const vertexShader = 'out vec2 screen; void main(){screen=uv; gl_Position=vec4(position.xy,0.,1.);}';
const fragmentShader = `
precision highp sampler3D;
uniform sampler3D film;
uniform float time, duration, frames, before, after, fade, spread, density, shading, saturation, motion;
uniform float glass, iridescence, refraction, shadow, aspect, sourceAspect;
uniform bool interpolateFrames, wrapTime, keyEnabled, floorEnabled;
uniform int shape, materialMode;
uniform float lean;
uniform bool studio;
uniform vec3 keyColor, eye;
in vec2 screen;
out vec4 result;

float frameZ(float seconds){
  float t = wrapTime ? mod(seconds,duration) : clamp(seconds,0.,duration);
  float index = t/duration*(frames-1.);
  return ((interpolateFrames ? index : floor(index+.5))+.5)/frames;
}

vec4 materialAt(vec3 p){
  vec2 uv;
  float phase;
  float mask=1.;
  float height=.88/max(1.,sourceAspect);
  float fringe=0.;
  vec3 normal=vec3(0.,0.,1.);
  if(shape==0 || shape==4){
    float angle=atan(p.z,p.x);
    phase=(angle+3.14159)/6.28318;
    if(shape==0 && (phase<.035 || phase>.965)) return vec4(0.);
    float radius=shape==4 ? .52+spread*.2 : .59+(phase-.5)*spread*.73;
    float lift=shape==4 ? 0. : (phase-.5)*spread*.48;
    uv=vec2((length(p.xz)-radius)/.43+.5,(p.y-lift)/(height*1.25)+.5);
    fringe=max(0.,max(abs(uv.x-.5),abs(uv.y-.5))-.5);
    if(fringe>(shape==4 ? 0. : .21)) return vec4(0.);
    uv=clamp(uv,.001,.999);
    normal=normalize(vec3(p.x,.35,p.z));
  }else{
    phase=p.z/(.16+1.5*spread)+.5;
    uv=vec2(p.x/(1.76*min(1.,sourceAspect))+.5,p.y/(2.*height)+.5);
    uv.x=(uv.x-.5)*(1.+lean*.5)+.5+(phase-.5)*lean*.65;
    if(shape==1) mask=1.-smoothstep(.11,.24,abs(fract(phase*8.+.5)-.5));
  }
  if(any(lessThan(uv,vec2(0.))) || any(greaterThan(uv,vec2(1.))) || phase<0. || phase>1.) return vec4(0.);
  float past=wrapTime ? before : min(before,time);
  float future=wrapTime ? after : min(after,max(0.,duration-time));
  float offset=mix(-past,future,phase);
  float seconds=time+offset;

  float z=frameZ(seconds);
  vec3 base=texture(film,vec3(uv,z)).rgb;
  vec3 prior=texture(film,vec3(uv,frameZ(seconds-duration/(frames-1.)))).rgb;
  float change=smoothstep(.018,.28,length(base-prior));
  mask*=mix(1.,change,motion);
  if(keyEnabled) mask*=smoothstep(.11,.34,distance(base,keyColor));
  float lum=dot(base,vec3(.21,.72,.07));
  // Stable world-space cells keep the particles attached during camera changes.
  vec3 cell=fract(p*vec3(36.,36.,29.)+.5)-.5;
  float dots=1.-smoothstep(.19,.46,length(cell));
  if(shape==3) mask*=dots;
  if(shape==0){
    mask*=mix(1.,dots,change*.9);
    if(fringe>0.) mask*=change*dots*(1.-smoothstep(0.,.21,fringe));
  }
  float rim=pow(1.-abs(dot(normal,normalize(eye-p))),2.);
  vec2 shift=(normal.xy*.55+vec2(uv.y-.5,uv.x-.5))*.13*refraction;
  vec3 through=texture(film,vec3(clamp(uv+shift,0.,1.),frameZ(seconds+.12*refraction))).rgb;
  vec3 color=mix(base,through+rim*vec3(.24,.48,.60),glass);
  color=mix(vec3(dot(color,vec3(.21,.72,.07))),color,saturation);
  vec3 prism=.5+.5*cos(6.28318*(rim+phase*.45+vec3(0.,.33,.67)));
  color+=prism*rim*glass*iridescence*.7;
  float opacityGain=1.;
  if(materialMode==1){
    // Concentrate opacity near the six faces, leaving footage inside the shell.
    vec3 edge=min(vec3(uv,phase),1.-vec3(uv,phase));
    float shell=1.-smoothstep(.012,.065,min(edge.x,min(edge.y,edge.z)));
    opacityGain=mix(.45,5.,shell);
    color=mix(color,color*.75+vec3(.25,.28,.32),shell*glass);
  }else if(materialMode==2){
    float sweep=1.-smoothstep(0.,.16,abs(fract(phase-time*.42+.5)-.5));
    color=mix(vec3(.07,.93,.92),vec3(.99,.62,.31),phase)*(.55+lum+sweep);
    opacityGain=.62+sweep*2.4;
  }else if(materialMode==3){
    float line=.5+.5*cos((uv.y*27.-time*2.)*6.28318);
    color=mix(vec3(.04,.35,.69),vec3(.38,.86,1.),lum)*(.48+.66*lum);
    opacityGain=.16+1.8*pow(line,3.);
  }else if(materialMode==4){
    color=mix(vec3(.31,.14,1.),vec3(1.,.23,.035),smoothstep(.2,.82,phase))*(.65+lum*1.5);
    opacityGain=.65+change;
  }else if(materialMode==5){
    color=mix(sqrt(color),vec3(1.,.72,.85),.28)*1.22;
  }
  color*=mix(1.,.58+.42*max(0.,dot(normal,normalize(vec3(-.4,.8,.65))))+.24*phase,shading);
  float age=abs(offset)/max(.001,offset<0.?before:after);
  float alpha=opacityGain*mask*density*(.018+.22*lum)*(1.-age*fade)*mix(1.,.68,glass);
  if(shape==1 || shape==3) alpha*=3.;
  return vec4(color,clamp(alpha,0.,.96));
}

vec2 interval(vec3 origin,vec3 dir){
  vec3 inv=1./(dir+vec3(.00001));
  vec3 a=(-vec3(1.14,.90,1.14)-origin)*inv, b=(vec3(1.14,.90,1.14)-origin)*inv;
  vec3 lo=min(a,b),hi=max(a,b);
  return vec2(max(0.,max(lo.x,max(lo.y,lo.z))),min(hi.x,min(hi.y,hi.z)));
}
void main(){
  vec3 forward=normalize(-eye), right=normalize(cross(forward,vec3(0.,1.,0.))), up=cross(right,forward);
  vec2 xy=(screen-.5)*2.;
  vec3 dir=normalize(forward+.43*(right*xy.x*max(1.,aspect)+up*xy.y*max(1.,1./aspect)));
  vec3 background=studio ? vec3(.86,.855,.88) : vec3(.016,.022,.036);
  float floorT=(-.91-eye.y)/dir.y;
  if(floorEnabled && floorT>0. && floorT<40.){
    vec3 hit=eye+dir*floorT;
    float light=(studio ? .74 : .12)*exp(-.19*dot(hit.xz,hit.xz));
    if(shadow>0. && light>.005){
      vec3 sun=normalize(vec3(-.45,1.,.32));
      vec2 bounds=interval(hit,sun);
      if(bounds.y>bounds.x){
        float opacity=0.;
        for(int i=0;i<16;i++){
          vec3 q=hit+sun*mix(bounds.x,bounds.y,(float(i)+.5)/16.);
          opacity+=materialAt(q).a;
        }
        light*=mix(1.,exp(-3.*opacity),shadow);
      }
    }
    if(studio) background=mix(background,vec3(.24)+light*.95,exp(-.04*dot(hit.xz,hit.xz)));
    else background+=light*vec3(.78,.87,1.);
  }
  vec2 bounds=interval(eye,dir);
  vec4 sum=vec4(0.);
  if(bounds.y>bounds.x){
    for(int i=0;i<64;i++){
      vec3 pos=eye+dir*mix(bounds.x,bounds.y,(float(i)+.5)/64.);
      vec4 sampleColor=materialAt(pos);
      float a=(1.-sum.a)*sampleColor.a;
      sum+=vec4(sampleColor.rgb*a,a);
      if(sum.a>.99) break;
    }
  }
  result=vec4(sum.rgb+(1.-sum.a)*background,1.);
}`;

const finishShader = `
precision highp sampler3D;
uniform sampler2D sculpture;
uniform sampler2D original;
uniform vec2 pixel;
uniform float glow, grain, mixAmount;
uniform int materialMode;
in vec2 screen;
out vec4 result;
void main(){
  vec3 color=texture(sculpture,screen).rgb;
  vec3 halo=vec3(0.);
  for(int i=0;i<12;i++){
    float a=float(i)*2.39996;
    vec2 delta=vec2(cos(a),sin(a))*sqrt(float(i)+1.)*2.;
    if(materialMode==5) delta*=2.6;
    halo+=max(vec3(0.),texture(sculpture,screen+delta*pixel).rgb-.16);
  }
  float noise=fract(sin(dot(floor(gl_FragCoord.xy),vec2(12.9898,78.233)))*43758.5453)-.5;
  color+=halo*glow*.26+noise*grain*.13;
  result=vec4(mix(texture(original,screen).rgb,color,mixAmount),1.);
}`;

export class TimeSculptureRenderer {
  constructor(canvas, width, height, volume, duration) {
    this.duration = duration;
    this.sourceCanvas = new OffscreenCanvas(width,height);
    this.sourceContext = this.sourceCanvas.getContext('2d');
    this.original = new THREE.CanvasTexture(this.sourceCanvas);
    this.original.generateMipmaps = false;
    this.original.minFilter = THREE.LinearFilter;
    this.renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true, alpha: false });
    this.renderer.setSize(width, height, false);
    this.textures = new TemporalTextureManager();
    const gl = this.renderer.getContext();
    this.texture = this.textures.createVolume(volume, gl.getParameter(gl.MAX_3D_TEXTURE_SIZE));
    this.target = new THREE.WebGLRenderTarget(width, height, { depthBuffer: false });
    this.camera = new THREE.Camera();
    const uniforms = Object.fromEntries(Object.entries(sculptureDefaults).map(([name,value]) => [name,{value}]));
    Object.assign(uniforms, {
      materialMode:{value:0}, film: {value:this.texture}, time:{value:0}, duration:{value:duration}, frames:{value:volume.depth},
      aspect:{value:width/height}, sourceAspect:{value:volume.width/volume.height}, eye:{value:new THREE.Vector3()},
      keyColor:{value:new THREE.Vector3()}, interpolateFrames:{value:true}, wrapTime:{value:false}, floorEnabled:{value:true},
      sculpture:{value:this.target.texture}, pixel:{value:new THREE.Vector2(1/width,1/height)}, original:{value:this.original}, mixAmount:{value:1}
    });
    this.uniforms = uniforms;
    this.surface = new THREE.ShaderMaterial({vertexShader, fragmentShader, uniforms, glslVersion:THREE.GLSL3});
    this.finish = new THREE.ShaderMaterial({vertexShader, fragmentShader:finishShader, uniforms, glslVersion:THREE.GLSL3});
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2,2), this.surface);
    this.quad.frustumCulled = false;
  }

  render(time, options, source) {
    const p = {...sculptureDefaults, ...options}, u = this.uniforms;
    for (const name of ['lean','studio','before','after','fade','spread','density','shading','saturation','motion','glass','iridescence','refraction','glow','grain','shadow','keyEnabled']) u[name].value=p[name];
    u.shape.value=['spiral','slices','volume','cloud','ring'].indexOf(p.shape);
    u.materialMode.value=['source','block','lidar','hologram','neon','dream'].indexOf(p.finish);
    u.eye.value.fromArray(({front:[0,.12,3.25], overhead:[0,3.25,.08], side:[3.25,.25,0]})[p.camera] || [1.85,1.55,2.45]);
    if (p.yaw || p.pitch) {
      const orbit = new THREE.Spherical().setFromVector3(u.eye.value);
      orbit.theta += p.yaw || 0;
      orbit.phi += p.pitch || 0;
      u.eye.value.setFromSpherical(orbit.makeSafe());
    }
    const rgb=parseInt(p.key.slice(1),16);
    u.keyColor.value.set((rgb>>16)/255,((rgb>>8)&255)/255,(rgb&255)/255);
    u.interpolateFrames.value=p.interpolate;
    u.wrapTime.value=p.loop;
    u.floorEnabled.value=p.floor;
    u.time.value=time;
    const progress=Math.max(0,Math.min(1,time/this.duration));
    if (source && p.transition !== 'none') {
      this.sourceContext.drawImage(source,0,0,this.sourceCanvas.width,this.sourceCanvas.height);
      this.original.needsUpdate=true;
    }
    const ramp = Math.min(1,(p.transition==='out' ? 1-progress : progress)*4);
    u.mixAmount.value=p.transition==='none' ? 1 : ramp*ramp*(3-2*ramp);
    this.quad.material=this.surface;
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.quad,this.camera);
    this.quad.material=this.finish;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.quad,this.camera);
  }

  dispose() {
    this.quad.geometry.dispose();
    this.surface.dispose();
    this.finish.dispose();
    this.original.dispose();
    this.target.dispose();
    this.textures.dispose();
    this.renderer.dispose();
  }
}
