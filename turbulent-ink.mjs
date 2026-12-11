import * as THREE from './node_modules/three/build/three.module.js';

const fragmentShader = `
uniform sampler2D photo;
uniform vec2 loopPhase;
uniform float motion, aspect;
varying vec2 uvImage;

float hash(vec2 p){
  return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);
}
float noise(vec2 p){
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
             mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float field(vec2 p){
  return noise(p)*.57 + noise(p*2.04)*.27 + noise(p*4.13)*.11 + noise(p*8.3)*.05;
}
vec2 swirl(vec2 p){
  vec2 d=vec2(.018,0.);
  return vec2(field(p+d.yx)-field(p-d.yx),field(p-d)-field(p+d));
}
void main(){
  vec2 shape=vec2(aspect,1.);
  vec2 p=(uvImage-.5)*shape;
  vec2 shift=loopPhase*.33*motion;
  vec2 q=p*5.+shift;
  q+=swirl(q+vec2(6.,3.))*5.;
  q+=swirl(q*1.68-shift)*2.8;
  float folds=field(q+vec2(field(q+9.),field(q+17.))*2.3);
  float veins=pow(1.-abs(2.*fract(folds*4.7)-1.),6.);
  float clouds=smoothstep(.34,.73,field(p*3.+q*.19));
  float wisps=smoothstep(.16,.79,clouds*.84+veins*.42);
  vec3 navy=mix(vec3(.018,.034,.073),vec3(.09,.135,.22),field(q*1.4));
  vec3 gold=mix(vec3(.51,.23,.037),vec3(1.,.76,.29),wisps);
  vec3 background=mix(navy,gold,wisps);
  background+=vec3(.17,.12,.055)*veins*clouds;

  vec2 drift=swirl(p*11.+shift*1.9)/shape;
  vec2 fringe=swirl(p*28.-shift)/shape;
  vec4 original=texture2D(photo,uvImage);
  vec4 warped=texture2D(photo,uvImage+(drift*.16+fringe*.09)*motion);
  vec3 imageColor=mix(original.rgb,warped.rgb,.62);
  float brightness=dot(imageColor,vec3(.21,.72,.07));
  float inkAmount=(.13+.34*wisps)*(1.-.6*brightness);
  vec3 painted=mix(imageColor,background,inkAmount);
  gl_FragColor=vec4(mix(background,painted,original.a),1.);
}`;

export class TurbulentInk {
  constructor() {
    this.renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
    this.geometry = new THREE.PlaneGeometry(2, 2);
    this.material = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 uvImage; void main(){uvImage=uv; gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader,
      uniforms: {
        photo: {value:null}, loopPhase:{value:new THREE.Vector2()},
        motion:{value:0}, aspect:{value:1}
      }
    });
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.Mesh(this.geometry, this.material));
    this.camera = new THREE.Camera();
  }

  render(context, source, phase, motion) {
    const uniforms = this.material.uniforms;
    if (this.source !== source) {
      uniforms.photo.value?.dispose();
      uniforms.photo.value = new THREE.CanvasTexture(source);
      this.source = source;
    }
    const { width, height } = context.canvas;
    if (this.renderer.domElement.width !== width || this.renderer.domElement.height !== height) {
      this.renderer.setSize(width, height, false);
    }
    uniforms.aspect.value = width / height;
    uniforms.loopPhase.value.set(Math.cos(phase), Math.sin(phase));
    uniforms.motion.value = motion;
    this.renderer.render(this.scene, this.camera);
    context.setTransform(1,0,0,1,0,0);
    context.globalAlpha = 1;
    context.drawImage(this.renderer.domElement, 0, 0);
  }
}
