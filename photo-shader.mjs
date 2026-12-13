import * as THREE from './node_modules/three/build/three.module.js';

// A photo is uploaded once and the same material drives preview and offscreen exports.
export class PhotoShader {
  constructor(fragmentShader, uniforms, alpha = false) {
    this.renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true, alpha, premultipliedAlpha: false });
    this.material = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 uvImage; void main(){uvImage=uv; gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader,
      uniforms: {
        photo: {value:null}, loopPhase:{value:new THREE.Vector2()},
        motion:{value:0}, aspect:{value:1}, ...uniforms
      }
    });
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material));
    this.camera = new THREE.Camera();
  }

  render(context, source, phase, motion, options) {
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
    this.configure(uniforms, options);
    this.renderer.render(this.scene, this.camera);
    context.setTransform(1,0,0,1,0,0);
    context.globalAlpha = 1;
    context.clearRect(0, 0, width, height);
    context.drawImage(this.renderer.domElement, 0, 0);
  }
}
