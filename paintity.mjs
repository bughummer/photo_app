import { TurbulentInk } from './turbulent-ink.mjs';
import { SmokyDissolution } from './smoky-dissolution.mjs';
import { createSmokeEditor } from './smoke-editor.mjs';
import { createPainterlyEditor } from './painterly-editor.mjs';
import { liquidMap } from './liquid-maps.mjs';

const $ = id => document.getElementById(id);
const stage = $('stage'), base = $('canvas'), canvas = $('paintityCanvas');
const panel = $('paintityControls'), play = $('paintityPlay'), gif = $('paintityGif');
const videoExport = $('paintityVideo'), mapInput = $('liquidMap'), pattern = $('liquidPattern');
const sample = document.createElement('canvas');
const reader = sample.getContext('2d', { willReadFrequently: true });
const preview = canvas.getContext('2d');
const duration = 4;
let source, active = false, playing = true, exporting = false;
let effect, ink, smoke;
const smoky = 'smoky-dissolution';
const painterly = 'painterly';
let comparing = false;
const smokeEditor = createSmokeEditor(draw, () => time/duration * Math.PI * 2);
const painter = createPainterlyEditor(draw);
let liquidCenter = {x:.5,y:.5};
let customMap, mapLoad = 0;
const isDisplacement = style => style === 'liquid-displacement';
const canPosition = () => effect === smoky || isDisplacement(effect);
const isPremadeMap = () => Number.isNaN(Number(pattern.value));
const displacementOptions = () => {
  const premade = isPremadeMap();
  return {
    ...liquidCenter,
    pattern: premade ? 4 : Number(pattern.value),
    map: premade ? liquidMap(pattern.value) : customMap,
    heightMap: premade || $('liquidMapMode').value === 'height',
    strength: Number($('liquidStrength').value) / 100
  };
};
let strokes = [], time = 0, epoch = 0, frame = 0, lastDraw = 0;

function fit() {
  if (!active || !source) return;
  const image = base.getBoundingClientRect(), parent = stage.getBoundingClientRect();
  Object.assign(canvas.style, {
    left: image.left - parent.left + 'px', top: image.top - parent.top + 'px',
    width: image.width + 'px', height: image.height + 'px'
  });
  smokeEditor.fit();
}
new ResizeObserver(fit).observe(stage);

function prepare() {
  if (effect === painterly) {
    canvas.width = source.width;
    canvas.height = source.height;
    return;
  }
  if (effect === smoky) {
    smoke ??= new SmokyDissolution();
    const scale = Math.min(1, 768 / Math.max(source.width, source.height));
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    return;
  }
  const scale = Math.min(1, 640 / Math.max(source.width, source.height));
  const width = sample.width = canvas.width = Math.max(1, Math.round(source.width * scale));
  const height = sample.height = canvas.height = Math.max(1, Math.round(source.height * scale));
  reader.drawImage(source, 0, 0, width, height);
  if (effect === 'turbulent-ink' || isDisplacement(effect)) {
    ink ??= new TurbulentInk();
    ink.source = null;
    return;
  }
  reader.globalCompositeOperation = 'destination-over';
  reader.fillStyle = '#dcd5c9';
  reader.fillRect(0, 0, width, height);
  reader.globalCompositeOperation = 'source-over';
  const pixels = reader.getImageData(0, 0, width, height).data;
  const offset = (x, y) => 4 * (Math.max(0, Math.min(height - 1, Math.round(y))) * width +
    Math.max(0, Math.min(width - 1, Math.round(x))));
  const luma = (x, y) => {
    const p = offset(x, y);
    return .21 * pixels[p] + .72 * pixels[p+1] + .07 * pixels[p+2];
  };
  const spacing = Number($('paintityBrush').value) * Math.max(width, height) / 640;
  const random = index => {
    const n = Math.sin(index * 127.1 + 7.9) * 43758.5453;
    return n - Math.floor(n);
  };
  strokes = [];
  for (const layer of [1.6, .82]) {
    const step = Math.max(3, spacing * layer);
    for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
      const seed = strokes.length * 4;
      const px = x + (random(seed) - .3) * step, py = y + (random(seed+1) - .3) * step;
      const p = offset(px, py), r = Math.max(1, step / 2);
      const gx = luma(px+r,py)-luma(px-r,py), gy = luma(px,py+r)-luma(px,py-r);
      const tilt = (random(seed+2)-.5)*.65;
      const angle = Math.hypot(gx,gy)>12 ? Math.atan2(gy,gx)+Math.PI/2+tilt : Math.sin(py/47+px/83)*.8+tilt;
      strokes.push({ x:px, y:py, angle, curve:random(seed+3)-.5, size:step*(.5+random(seed+2)), phase:px/57+py/82,
        color:`rgb(${pixels[p]},${pixels[p+1]},${pixels[p+2]})`, length:step*(.9+random(seed+3)) });
    }
  }
}

function render(context, seconds, motion, marks = strokes, underpainting = effect === smoky ? painter.smokeBase : sample, style = effect, options) {
  const phase = seconds / duration * Math.PI * 2;
  if (style === smoky) {
    smoke.render(context, underpainting, phase, motion, options ?? smokeEditor.areas);
    return;
  }
  if (style === 'turbulent-ink' || isDisplacement(style)) {
    ink.render(context, underpainting, phase, motion, isDisplacement(style) ? options ?? displacementOptions() : undefined);
    return;
  }
  const { width, height } = underpainting;
  context.setTransform(context.canvas.width / width, 0, 0, context.canvas.height / height, 0, 0);
  context.globalAlpha = 1;
  context.drawImage(underpainting, 0, 0);
  context.lineCap = 'butt';
  context.globalAlpha = .88;
  for (const mark of marks) {
    const wave = phase + mark.phase;
    const angle = mark.angle + .28 * motion * Math.sin(wave);
    const x = mark.x + mark.size * motion * .55 * Math.sin(wave);
    const y = mark.y + mark.size * motion * .42 * Math.cos(wave);
    const dx = Math.cos(angle) * mark.length, dy = Math.sin(angle) * mark.length;
    context.strokeStyle = mark.color;
    context.lineWidth = mark.size * .91;
    context.beginPath();
    context.moveTo(x-dx, y-dy);
    context.quadraticCurveTo(x-dy*mark.curve, y+dx*mark.curve, x+dx, y+dy);
    context.stroke();
    context.lineWidth = Math.max(.5, mark.size * .09);
    context.beginPath();
    for (const side of [-.5, .52]) {
      const offset = mark.size * side / mark.length;
      context.moveTo(x-dx*.78-dy*offset, y-dy*.78+dx*offset);
      context.quadraticCurveTo(x-dy*(mark.curve+offset), y+dx*(mark.curve+offset),
        x+dx*(1+side*mark.curve)-dy*offset, y+dy*(1+side*mark.curve)+dx*offset);
    }
    context.stroke();
  }
}

const motion = () => Number($('paintityMotion').value) / 100;
function draw() {
  if (!active || !source) return;
  if (effect === smoky) $('smokySelection').style.visibility = comparing ? 'hidden' : '';
  if (comparing || effect === painterly) {
    const image = comparing ? source : painter.image ?? source;
    preview.clearRect(0, 0, canvas.width, canvas.height);
    preview.drawImage(image, 0, 0, canvas.width, canvas.height);
    return;
  }
  render(preview, time, motion());
}
function tick(now) {
  frame = 0;
  if (!active || !source || !playing) return;
  if (!(exporting && effect === smoky) && now-lastDraw >= 1000/24) {
    lastDraw = now;
    time = ((now-epoch)/1000) % duration;
    if (effect !== smoky || smokeEditor.areas.animating) draw();
  }
  frame = requestAnimationFrame(tick);
}
function sync() {
  cancelAnimationFrame(frame);
  canvas.hidden = !active || !source;
  play.disabled = !source;
  play.textContent = effect === smoky ? (playing ? 'Pause all' : 'Play all') :
    (playing ? 'Pause animation' : 'Play animation');
  gif.disabled = !source || exporting;
  videoExport.disabled = !source || exporting;
  if (!active || !source) return;
  fit();
  draw();
  epoch = performance.now()-time*1000;
  if (playing && effect !== painterly) frame = requestAnimationFrame(tick);
}
for (const button of document.querySelectorAll('[data-brush]')) button.addEventListener('click', () => {
  const selected = button.dataset.brush;
  const painting = selected === painterly;
  const next = selected === 'paintity' || selected === 'turbulent-ink' || isDisplacement(selected) || selected === smoky || painting;
  if (effect === selected || (!active && !next)) return;
  comparing = false;
  effect = selected;
  active = next;
  $('paintityBrushControls').hidden = selected !== 'paintity';
  const liquid = isDisplacement(selected), dissolving = selected === smoky;
  $('smokyControls').hidden = $('smokyVariation').hidden = $('smokyReset').hidden = !dissolving;
  $('painterlyControls').hidden = $('paintVariation').hidden = $('paintReset').hidden = !painting;
  $('animationActions').hidden = $('paintityStatus').hidden = painting;
  $('smokyActions').hidden = !(painting || dissolving);
  $('brushActions').hidden = $('otherMotion').hidden = painting || dissolving;
  painter.activate(painting);
  smokeEditor.activate(dissolving);
  if (!exporting) $('paintityStatus').textContent = '';
  $('liquidControls').hidden = !liquid;
  canvas.classList.toggle('positionable', canPosition());
  canvas.tabIndex = canPosition() ? 0 : -1;
  canvas.setAttribute('aria-label', liquid ? 'Liquid Displacement preview. Drag or use arrow keys to position the effect.' :
    painting ? 'Full photo painting preview' :
    dissolving ? 'Paint a new smoke area or select a stroke. Use arrows to move the brush and Space to paint.' :
    selected === 'turbulent-ink' ? 'Animated Turbulent Ink preview' : 'Animated Paintity preview');
  panel.hidden = !active;
  stage.classList.toggle('paintity-active', active);
  $('brushControls').hidden = active || stage.matches('.fractured-active, .eroded-active');
  stage.classList.toggle('smoky-active', dissolving);
  stage.classList.toggle('painterly-active', painting);
  if (active && source) prepare();
  sync();
});
window.addEventListener('photo-flow:image-loaded', event => {
  source = event.detail.source;
  painter.load(source);
  smokeEditor.load(source, event.detail.smokeExample);
  comparing = false;
  liquidCenter = {x:.5,y:.5};
  time = 0;
  if (active) prepare();
  sync();
});
$('paintityBrush').oninput = () => { if (source) { prepare(); draw(); } };
$('paintityMotion').oninput = draw;
function updateLiquidPattern() {
  $('saveLiquidMap').disabled = !isPremadeMap();
  $('liquidMapModeLabel').hidden = pattern.value !== '4';
  draw();
}
pattern.oninput = updateLiquidPattern;
$('liquidStrength').oninput = $('liquidMapMode').oninput = draw;
$('saveLiquidMap').onclick = () => {
  if (!isPremadeMap()) return;
  const name = pattern.value;
  liquidMap(name).toBlob(blob => { if (blob) download(blob, 'png', 'map-' + name); }, 'image/png');
};
mapInput.onchange = async () => {
  const file = mapInput.files[0];
  if (!file) return;
  mapInput.value = '';
  const load = ++mapLoad;
  const status = $('paintityStatus');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    if (load !== mapLoad) return;
    const map = document.createElement('canvas');
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    map.width = Math.max(1, Math.round(bitmap.width * scale));
    map.height = Math.max(1, Math.round(bitmap.height * scale));
    map.getContext('2d').drawImage(bitmap, 0, 0, map.width, map.height);
    customMap = map;
    pattern.querySelector('[value="4"]').disabled = false;
    pattern.value = '4';
    liquidCenter = {x:.5,y:.5};
    status.textContent = 'Loaded displacement map ' + file.name;
    updateLiquidPattern();
  } catch {
    if (load === mapLoad) status.textContent = 'Could not read that map. Choose a PNG, JPEG or WebP image.';
  } finally {
    bitmap?.close();
  }
};
function moveCenter(x, y) {
  const center = {x:Math.max(0,Math.min(1,x)), y:Math.max(0,Math.min(1,y))};
  liquidCenter = center;
  draw();
}
function movePointer(event) {
  const rect = canvas.getBoundingClientRect();
  moveCenter((event.clientX-rect.left)/rect.width, 1-(event.clientY-rect.top)/rect.height);
}
canvas.addEventListener('pointerdown', event => {
  if (!isDisplacement(effect) || event.button !== 0 || !event.isPrimary) return;
  canvas.setPointerCapture(event.pointerId);
  movePointer(event);
});
canvas.addEventListener('pointermove', event => {
  if (isDisplacement(effect) && canvas.hasPointerCapture(event.pointerId)) movePointer(event);
});
canvas.addEventListener('keydown', event => {
  const offsets = {ArrowLeft:[-.025,0], ArrowRight:[.025,0], ArrowUp:[0,.025], ArrowDown:[0,-.025]};
  const offset = offsets[event.key];
  if (!isDisplacement(effect) || !offset) return;
  event.preventDefault();
  moveCenter(liquidCenter.x+offset[0], liquidCenter.y+offset[1]);
});

const compare = $('smokyCompare');
compare.onpointerdown = event => {
  if (!event.isPrimary || event.button !== 0) return;
  compare.setPointerCapture(event.pointerId);
  comparing = true;
  draw();
};
compare.onkeydown = event => {
  if (event.key !== ' ' && event.key !== 'Enter') return;
  event.preventDefault();
  comparing = true;
  draw();
};
compare.onlostpointercapture = compare.onkeyup = compare.onblur = () => {
  comparing = false;
  draw();
};
play.onclick = () => {
  playing = !playing;
  sync();
};

function download(blob, extension, style = effect) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'photo-flow-' + style + '.' + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
window.PhotoFlowPaintityImage = {
  exportStill() {
    const style = effect;
    if (source && active) {
      // Keep the live viewport small, but sample the working photo for stills.
      let still = style === painterly ? painter.image : canvas;
      if (!still) return;
      if (style === smoky) {
        still = document.createElement('canvas');
        still.width = source.width;
        still.height = source.height;
        render(still.getContext('2d'), time, motion());
      }
      const frame = PhotoProtection.composite(still, PhotoProtection.snapshot());
      const save = blob => { if (blob) download(blob, 'png', style); };
      if (frame === still) still.toBlob(save, 'image/png');
      else frame.convertToBlob().then(save);
    }
  }
};
async function exportLoop(asVideo) {
  if (!source || !active || exporting || effect === painterly) return;
  exporting = gif.disabled = videoExport.disabled = true;
  const status = $('paintityStatus');
  const marks = strokes, movement = motion();
  const style = effect;
  const settings = style === smoky ? smokeEditor.areas.snapshot() : isDisplacement(style) ? displacementOptions() : undefined;
  const protection = PhotoProtection.snapshot();
  // The original image is immutable. Other effects reuse a mutable, scaled canvas.
  const underpainting = style === smoky ? painter.smokeBase : sample.cloneNode();
  if (style !== smoky) underpainting.getContext('2d').drawImage(sample, 0, 0);
  status.textContent = asVideo ? 'Preparing video…' : 'Encoding GIF…';
  let video;
  try {
    if (asVideo) {
      const { Output, Mp4OutputFormat, WebMOutputFormat, BufferTarget, CanvasSource, canEncodeVideo } =
        await import('./node_modules/mediabunny/dist/bundles/mediabunny.mjs');
      const scale = Math.min(1, 1080 / Math.max(underpainting.width, underpainting.height));
      const width = Math.max(2, Math.floor(underpainting.width*scale/2)*2);
      const height = Math.max(2, Math.floor(underpainting.height*scale/2)*2);
      const frameRate = 24;
      const options = {width,height,frameRate};
      const mp4 = await canEncodeVideo('avc', options);
      if (!mp4 && !await canEncodeVideo('vp9', options)) throw new Error('This browser cannot encode MP4 or WebM.');
      const output = new OffscreenCanvas(width,height);
      const context = output.getContext('2d', {alpha:false});
      const target = new BufferTarget();
      video = new Output({format:mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(),target});
      const track = new CanvasSource(output,{codec:mp4 ? 'avc' : 'vp9',bitrate:3_000_000,keyFrameInterval:1});
      video.addVideoTrack(track,{frameRate});
      await video.start();
      const count = duration*frameRate;
      for (let i=0;i<count;i++) {
        const time = i/frameRate;
        render(context,time,movement,marks,underpainting,style,settings);
        PhotoProtection.apply(context, protection);
        await track.add(time,1/frameRate);
        if (i%4===0) {
          status.textContent = `Encoding video… ${Math.round((i+1)/count*100)}%`;
          await new Promise(resolve=>setTimeout(resolve,0));
        }
      }
      await video.finalize();
      if (!target.buffer) throw new Error('The video encoder produced no data.');
      download(new Blob([target.buffer],{type:mp4 ? 'video/mp4' : 'video/webm'}),mp4 ? 'mp4' : 'webm',style);
      status.textContent = mp4 ? 'MP4 saved.' : 'WebM saved.';
      return;
    }
    const { GIFEncoder, quantize, applyPalette } = await import('./node_modules/gifenc/dist/gifenc.esm.js');
    const output = document.createElement('canvas');
    const scale = Math.min(1, 480 / Math.max(underpainting.width, underpainting.height));
    const width = output.width = Math.max(1, Math.round(underpainting.width*scale));
    const height = output.height = Math.max(1, Math.round(underpainting.height*scale));
    const context = output.getContext('2d', { alpha: false, willReadFrequently: true });
    const encoder = GIFEncoder();
    const delay = 80, count = duration * 1000 / delay;
    if (style !== 'paintity') {
      render(context, 0, movement, marks, underpainting, style, settings);
      PhotoProtection.apply(context, protection);
    }
    const palettePixels = style !== 'paintity'
      ? context.getImageData(0, 0, width, height).data
      : underpainting.getContext('2d').getImageData(0, 0, underpainting.width, underpainting.height).data;
    const palette = quantize(palettePixels, 256);
    // gifenc rounds similar colors together in scan order. A moving wisp can
    // otherwise change the palette index of a stationary pixel later in the row.
    const reference = style === smoky ? new Uint32Array(palettePixels.buffer) : null;
    const initialIndices = reference && applyPalette(palettePixels, palette);
    for (let i = 0; i < count; i++) {
      let indices = initialIndices;
      if (i || !initialIndices) {
        render(context, i*delay/1000, movement, marks, underpainting, style, settings);
        PhotoProtection.apply(context, protection);
        const pixels = context.getImageData(0, 0, width, height).data;
        indices = applyPalette(pixels, palette);
        if (reference) {
          const colors = new Uint32Array(pixels.buffer);
          for (let p=0; p<colors.length; p++) {
            if (colors[p] === reference[p]) indices[p] = initialIndices[p];
          }
        }
      }
      encoder.writeFrame(indices, width, height, i ? {delay} : {palette, delay, repeat:0});
      if (i%4===0) {
        status.textContent = `Encoding GIF… ${Math.round((i+1)/count*100)}%`;
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    encoder.finish();
    download(new Blob([encoder.bytes()], {type:'image/gif'}), 'gif', style);
    status.textContent = 'GIF saved.';
  } catch (error) {
    if (video && !['finalized','canceled'].includes(video.state)) await video.cancel().catch(()=>{});
    status.textContent = `Could not export ${asVideo ? 'video' : 'GIF'}. ` + error.message;
  } finally {
    exporting = false;
    gif.disabled = videoExport.disabled = !source;
  }
}
gif.onclick = () => exportLoop(false);
videoExport.onclick = () => exportLoop(true);
