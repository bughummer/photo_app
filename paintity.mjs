import { TurbulentInk } from './turbulent-ink.mjs';

const $ = id => document.getElementById(id);
const stage = $('stage'), base = $('canvas'), canvas = $('paintityCanvas');
const panel = $('paintityControls'), play = $('paintityPlay'), gif = $('paintityGif');
const sample = document.createElement('canvas');
const reader = sample.getContext('2d', { willReadFrequently: true });
const preview = canvas.getContext('2d');
const duration = 4;
let source, active = false, playing = true, exporting = false;
let effect, ink;
let strokes = [], time = 0, epoch = 0, frame = 0, lastDraw = 0;

function fit() {
  if (!active || !source) return;
  const image = base.getBoundingClientRect(), parent = stage.getBoundingClientRect();
  Object.assign(canvas.style, {
    left: image.left - parent.left + 'px', top: image.top - parent.top + 'px',
    width: image.width + 'px', height: image.height + 'px'
  });
}
new ResizeObserver(fit).observe(stage);

function prepare() {
  const scale = Math.min(1, 640 / Math.max(source.width, source.height));
  const width = sample.width = canvas.width = Math.max(1, Math.round(source.width * scale));
  const height = sample.height = canvas.height = Math.max(1, Math.round(source.height * scale));
  reader.drawImage(source, 0, 0, width, height);
  if (effect === 'turbulent-ink') {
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
      strokes.push({ x:px, y:py, angle, size:step, phase:px/57+py/82,
        color:`rgb(${pixels[p]},${pixels[p+1]},${pixels[p+2]})`, length:step*(.9+random(seed+3)) });
    }
  }
}

function render(context, seconds, motion, marks = strokes, underpainting = sample, style = effect) {
  const phase = seconds / duration * Math.PI * 2;
  if (style === 'turbulent-ink') {
    ink.render(context, underpainting, phase, motion);
    return;
  }
  const { width, height } = underpainting;
  context.setTransform(context.canvas.width / width, 0, 0, context.canvas.height / height, 0, 0);
  context.globalAlpha = 1;
  context.drawImage(underpainting, 0, 0);
  context.lineCap = 'round';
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
    context.quadraticCurveTo(x-dy*.17, y+dx*.17, x+dx, y+dy);
    context.stroke();
  }
}

const motion = () => Number($('paintityMotion').value) / 100;
function draw() { if (active && source) render(preview, time, motion()); }
function tick(now) {
  frame = 0;
  if (!active || !source || !playing) return;
  if (now-lastDraw >= 1000/24) {
    lastDraw = now;
    time = ((now-epoch)/1000) % duration;
    draw();
  }
  frame = requestAnimationFrame(tick);
}
function sync() {
  cancelAnimationFrame(frame);
  canvas.hidden = !active || !source;
  play.disabled = !source;
  gif.disabled = !source || exporting;
  if (!active || !source) return;
  fit();
  draw();
  epoch = performance.now()-time*1000;
  if (playing) frame = requestAnimationFrame(tick);
}
for (const button of document.querySelectorAll('[data-brush]')) button.addEventListener('click', () => {
  const selected = button.dataset.brush;
  const next = selected === 'paintity' || selected === 'turbulent-ink';
  if (effect === selected || (!active && !next)) return;
  effect = selected;
  active = next;
  $('paintityBrushControls').hidden = selected !== 'paintity';
  canvas.setAttribute('aria-label', selected === 'turbulent-ink' ? 'Animated Turbulent Ink preview' : 'Animated Paintity preview');
  panel.hidden = !active;
  stage.classList.toggle('paintity-active', active);
  $('brushControls').hidden = active || stage.matches('.fractured-active, .eroded-active');
  if (active && source) prepare();
  sync();
});
window.addEventListener('photo-flow:image-loaded', event => {
  source = event.detail.source;
  time = 0;
  if (active) prepare();
  sync();
});
$('paintityBrush').oninput = () => { if (source) { prepare(); draw(); } };
$('paintityMotion').oninput = draw;
play.onclick = () => {
  playing = !playing;
  play.textContent = playing ? 'Pause animation' : 'Play animation';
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
    if (source && active) canvas.toBlob(blob => { if (blob) download(blob, 'png', style); }, 'image/png');
  }
};
gif.onclick = async () => {
  if (!source || !active || exporting) return;
  exporting = gif.disabled = true;
  const status = $('paintityStatus');
  const marks = strokes, movement = motion();
  const style = effect;
  const underpainting = document.createElement('canvas');
  underpainting.width = sample.width;
  underpainting.height = sample.height;
  underpainting.getContext('2d').drawImage(sample, 0, 0);
  status.textContent = 'Encoding GIF…';
  try {
    const { GIFEncoder, quantize, applyPalette } = await import('./node_modules/gifenc/dist/gifenc.esm.js');
    const output = document.createElement('canvas');
    const scale = Math.min(1, 480 / Math.max(underpainting.width, underpainting.height));
    const width = output.width = Math.max(1, Math.round(underpainting.width*scale));
    const height = output.height = Math.max(1, Math.round(underpainting.height*scale));
    const context = output.getContext('2d', { alpha: false, willReadFrequently: true });
    const encoder = GIFEncoder();
    const delay = 80, count = duration * 1000 / delay;
    if (style === 'turbulent-ink') render(context, 0, movement, marks, underpainting, style);
    const palettePixels = style === 'turbulent-ink'
      ? context.getImageData(0, 0, width, height).data
      : underpainting.getContext('2d').getImageData(0, 0, underpainting.width, underpainting.height).data;
    const palette = quantize(palettePixels, 256);
    for (let i = 0; i < count; i++) {
      render(context, i*delay/1000, movement, marks, underpainting, style);
      const pixels = context.getImageData(0, 0, width, height).data;
      encoder.writeFrame(applyPalette(pixels, palette), width, height, i ? {delay} : {palette, delay, repeat:0});
      if (i%4===0) {
        status.textContent = `Encoding GIF… ${Math.round((i+1)/count*100)}%`;
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    encoder.finish();
    download(new Blob([encoder.bytes()], {type:'image/gif'}), 'gif', style);
    status.textContent = 'GIF saved.';
  } catch (error) {
    status.textContent = 'Could not export GIF. ' + error.message;
  } finally {
    exporting = false;
    gif.disabled = !source;
  }
};
