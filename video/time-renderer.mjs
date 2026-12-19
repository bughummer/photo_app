import { CAPACITY, TimeHistory, timeSettings } from './time-effects.mjs';
import * as shader from './time-shaders.mjs';

function program(gl, vertex, fragment, capture = false) {
  const linked = gl.createProgram();
  try {
    for (const [kind, source] of [[gl.VERTEX_SHADER,vertex], [gl.FRAGMENT_SHADER,fragment]]) {
      const stage = gl.createShader(kind);
      gl.shaderSource(stage, source);
      gl.compileShader(stage);
      const error = !gl.getShaderParameter(stage, gl.COMPILE_STATUS) && gl.getShaderInfoLog(stage);
      gl.attachShader(linked, stage);
      gl.deleteShader(stage);
      if (error) throw new Error(error);
    }
    if (capture) gl.transformFeedbackVaryings(linked, ['vertexTime', 'tint'], gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(linked);
    if (!gl.getProgramParameter(linked, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(linked));
    const locations = {};
    for (let i = 0; i < gl.getProgramParameter(linked, gl.ACTIVE_UNIFORMS); i++) {
      const name = gl.getActiveUniform(linked, i).name.replace('[0]', '');
      locations[name] = gl.getUniformLocation(linked, name);
    }
    return { linked, locations };
  } catch (error) {
    gl.deleteProgram(linked);
    throw error;
  }
}

function drawGrid(width, height, maxCells) {
  const k = Math.min(1, Math.sqrt(maxCells / (width * height)));
  return [Math.max(2, Math.floor(width * k)), Math.max(2, Math.floor(height * k))];
}

export class TimeRenderer {
  history = new TimeHistory();
  programs = new Map();

  constructor(canvas, width, height) {
    canvas.width = width;
    canvas.height = height;
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext('webgl2', { preserveDrawingBuffer:true, alpha:false, depth:true });
    if (!gl) throw new Error('These motion effects need WebGL 2.');
    gl.viewport(0, 0, width, height);
    const allocate = (unit, target) => {
      const texture = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(target, texture);
      gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return texture;
    };
    this.frames = allocate(0, gl.TEXTURE_2D_ARRAY);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, width, height, CAPACITY);
    this.field = allocate(1, gl.TEXTURE_2D);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    this.target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.field, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.brush = allocate(2, gl.TEXTURE_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    this.setModel(null);
  }

  setBrush(pixels) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE2);
    if (pixels instanceof Uint8Array) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.canvas.width, this.canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    } else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  }

  setModel(data) {
    const gl = this.gl;
    if (this.landmarks) gl.deleteBuffer(this.landmarks);
    this.landmarks = null;
    this.vertices = 0;
    if (!data?.length) {
      gl.disableVertexAttribArray(0);
      gl.disableVertexAttribArray(1);
      return;
    }
    this.vertices = data.length / 8;
    this.landmarks = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.landmarks);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    for (let location = 0; location < 2; location++) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 4, gl.FLOAT, false, 32, 16 * location);
    }
  }

  load({ buffer, timestamps }) {
    const gl = this.gl;
    this.history = new TimeHistory();
    for (const t of timestamps) this.history.push(t);
    gl.activeTexture(gl.TEXTURE0);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, 0, this.canvas.width, this.canvas.height,
      timestamps.length, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(buffer));
    this.fieldKey = null;
  }

  capture(source, time) {
    const gl = this.gl, {width,height} = this.canvas;
    if ((source.videoWidth || source.width) !== width || (source.videoHeight || source.height) !== height) {
      this.scale ??= new OffscreenCanvas(width, height);
      this.scale.getContext('2d').drawImage(source, 0, 0, width, height);
      source = this.scale;
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, this.history.push(time), width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.fieldKey = null;
  }

  render(raw, captureCloud = false) {
    const gl = this.gl, {width,height} = this.canvas;
    const p = timeSettings(raw.name, raw);
    let recent = this.history.recent(p.span);
    if (!recent.length) return;
    if (p.poses && recent.length > p.poses) {
      const stride = (recent.length - 1)/(p.poses - 1);
      recent = Array.from({length:p.poses}, (_,i) => recent[Math.round(i*stride)]);
    }
    const now = recent[0].time;
    const n = recent.length;
    const reconstruction = !!this.vertices;
    const use = (vertex, fragment, grid) => {
      const key = vertex + '/' + fragment;
      if (!this.programs.has(key)) {
        this.programs.set(key, program(gl, shader[vertex], shader[fragment], vertex === 'cloudVertex'));
      }
      const { linked, locations:u } = this.programs.get(key);
      gl.useProgram(linked);
      gl.uniform2f(u.resolution, width, height);
      gl.uniform1i(u.frames, 0);
      gl.uniform1i(u.field, 1);
      gl.uniform1i(u.brush, 2);
      gl.uniform1i(u.count, n);
      gl.uniform1i(u.mode, p.mode || 0);
      gl.uniform1i(u.reconstructed, reconstruction);
      gl.uniform1i(u.terrain, p.name === 'motion-topography');
      gl.uniform1iv(u.slots, recent.map(frame => frame.slot));
      gl.uniform1fv(u.ages, recent.map(frame => now - frame.time));
      gl.uniform1f(u.now, now);
      gl.uniform2f(u.center, p.x || 0, p.y || 0);
      if (grid) gl.uniform2fv(u.grid, grid);
      for (const key of ['span','levels','lines','size','yaw','pitch','zoom']) {
        if (u[key]) gl.uniform1f(u[key], p[key]);
      }
      for (const key of ['strength','fade','relief','smoothing','threshold','spread','twist','drift',
        'erosion','scatter','bristle','depth','slice','thickness']) {
        if (u[key]) gl.uniform1f(u[key], p[key]/100);
      }
      gl.uniform1f(u.angle, (p.angle || 0)*Math.PI/180);
      gl.uniform1f(u.backdrop, (p.background || 0)/100);
      gl.uniform1f(u.impasto, (p.texture || 0)/100);
    };
    const quad = name => {
      use('screen', name);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (p.name === 'temporal-long-exposure') return quad('exposure');
    if (p.name === 'temporal-paint') return quad('paint');

    const terrain = p.name === 'motion-topography';
    const key = [n,terrain,p.threshold,p.span].join('/');
    if (!reconstruction && this.fieldKey !== key) {
      use('screen', 'background');
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.fieldKey = key;
    }
    if (p.name === 'temporal-fractal') return quad('fractal');
    if (!captureCloud) {
      gl.clearColor(.014, .023, .042, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }
    if (terrain) {
      gl.enable(gl.DEPTH_TEST);
      const grid = drawGrid(width,height,80000);
      use('terrainVertex','terrainColor',grid);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, grid[0]*2, grid[1]-1);
      return;
    }
    const cloud = p.name === '4d-photography';
    if (!cloud) quad('decayBase');
    const grid = drawGrid(width,height,(cloud ? 540000 : 245000) / n);
    use(cloud ? 'cloudVertex' : 'decayParticles', 'speck', grid);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const vertices = this.vertices || grid[0]*grid[1];
    const layers = reconstruction ? 1 : n;
    const draw = () => gl.drawArraysInstanced(gl.POINTS, 0, vertices, layers);
    if (cloud && captureCloud) return this.readPoints(vertices * layers, draw);
    draw();
  }

  // Capture exactly the 3D samples in the selected slices, before the camera
  // projection. No CPU readback is needed during normal playback.
  readPoints(count, draw) {
    const gl = this.gl, buffer = gl.createBuffer();
    try {
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, buffer);
      gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, count*32, gl.STREAM_READ);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buffer);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      draw();
      gl.endTransformFeedback();
      const data = new Float32Array(count*8);
      gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, data);
      return data;
    } finally {
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.deleteBuffer(buffer);
    }
  }

  dispose() {
    const gl = this.gl;
    this.setModel(null);
    gl.useProgram(null);
    for (const {linked} of this.programs.values()) gl.deleteProgram(linked);
    gl.deleteFramebuffer(this.target);
    for (const texture of [this.frames,this.field,this.brush]) gl.deleteTexture(texture);
    if (this.scale) this.scale.width = this.scale.height = 0;
  }
}

export function timePLY(points) {
  let count = 0;
  for (let i=7; i<points.length; i+=8) if (points[i] >= .01) count++;
  if (!count) throw new Error('No points in this slice. Widen the time slice or lower the motion threshold.');
  const header = ['ply','format binary_little_endian 1.0','comment Photo Flow time in seconds, Y up',
    'element vertex ' + count,'property float x','property float y','property float z','property float time',
    'property uchar red','property uchar green','property uchar blue','end_header',''].join('\n');
  const view = new DataView(new ArrayBuffer(count*19));
  let offset = 0;
  for (let i=0; i<points.length; i+=8) {
    if (points[i+7] < .01) continue;
    for (let k=0;k<4;k++) view.setFloat32(offset+4*k, points[i+k], true);
    for (let k=0;k<3;k++) view.setUint8(offset+16+k, Math.round(255*Math.max(0,Math.min(1,points[i+4+k]))));
    offset+=19;
  }
  return new Blob([header,view], {type:'application/octet-stream'});
}
