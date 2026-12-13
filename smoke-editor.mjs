import { SmokeAreas } from './smoke-areas.mjs';

const $ = id => document.getElementById(id);
const canvas = $('paintityCanvas'), stage = $('stage');
const brush = $('smokyBrush'), list = $('smokyArea');
const sliders = [...$('smokyControls').querySelectorAll('[data-setting]')];
const ring = $('smokyPointer'), overlay = $('smokySelection');

// Only the built-in example starts with brushwork. It uses the same tool as an upload.
function paintExample(areas) {
  const { width, height } = areas.mask;
  function paint(size, settings, path) {
    areas.newArea();
    Object.assign(areas.draft, settings);
    path.forEach(([x,y], index) => {
      const point = {x:x*width, y:y*height};
      if (!index) areas.start(point, size*width);
      else areas.extend(point);
    });
  }
  paint(.215, {angle:49,reach:151,density:140}, [[.42,.37],[.54,.33],[.64,.25],[.72,.17]]);
  paint(.17, {angle:-54,width:66,reach:116,motion:31}, [[.46,.84],[.34,.81],[.21,.72]]);
  areas.selected = areas.areas.get(1);
}

export function createSmokeEditor(draw, getPhase) {
  let areas, source, example, active = false, pointer = null, position;
  let showMask = false;
  function clearPointer() {
    if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    pointer = null;
    position = null;
    ring.hidden = true;
  }
  function showSelection(bounds) {
    overlay.hidden = !active || !showMask || !areas?.selected;
    if (overlay.hidden) return;
    const { width, height, data } = areas.mask;
    // While brushing, only refresh the part of the overlay the brush just crossed.
    const {left, top, right, bottom} = bounds ?? {left:0, top:0, right:width, bottom:height};
    if (left >= right || top >= bottom) return;
    const ctx = overlay.getContext('2d');
    const pixels = ctx.createImageData(right-left, bottom-top);
    let out = 0;
    for (let y=top; y<bottom; y++) {
      for (let x=left; x<right; x++,out+=4) {
        const i = (y*width+x)*4;
        if (data[i]+256*data[i+1] !== areas.selected.id) continue;
        pixels.data[out]=116;
        pixels.data[out+1]=245;
        pixels.data[out+2]=219;
        pixels.data[out+3]=107;
      }
    }
    ctx.putImageData(pixels,left,top);
  }
  function readout(slider) {
    $(slider.id+'Value').value = slider.value + (slider.dataset.setting === 'angle' ? '°' : '%');
  }
  function refresh() {
    const current = areas.selected;
    list.replaceChildren(new Option('New stroke',''));
    for (const {id,paused} of areas.areas.values()) {
      list.add(new Option('Area '+id+(paused ? ' · paused' : ''),String(id)));
    }
    list.value = current?.id ?? '';
    for (const slider of sliders) {
      slider.value = areas.settings[slider.dataset.setting];
      readout(slider);
    }
    for (const id of ['smokyNew','smokyDelete','smokyFreeze','smokyShow','smokyVariation']) {
      $(id).disabled = !current;
    }
    $('smokyFreeze').textContent = current?.paused ? 'Animate area' : 'Pause area';
    $('smokyShow').textContent = showMask ? 'Hide mask' : 'Show mask';
    $('smokyShow').setAttribute('aria-pressed',String(showMask));
    showSelection();
  }

  function load(image, isExample) {
    clearPointer();
    source = image;
    example = isExample;
    areas = null;
    showMask = false;
    if (active) activate(true);
  }
  function activate(enabled) {
    active = enabled;
    clearPointer();
    if (active) {
      if (!areas) {
        areas = new SmokeAreas(source?.width ?? 1, source?.height ?? 1);
        if (example) paintExample(areas);
      }
      refresh();
    } else overlay.hidden = true;
  }
  function fit() {
    if (!active || !source) return;
    overlay.style.cssText = canvas.style.cssText;
    if (overlay.width !== source.width || overlay.height !== source.height) {
      overlay.width = source.width;
      overlay.height = source.height;
      showSelection();
    }
  }

  function diameter() {
    return Math.max(2, Number(brush.value)/100 * Math.min(source.width, source.height));
  }
  function showPointer(point) {
    position = point;
    const rect = canvas.getBoundingClientRect(), parent = stage.getBoundingClientRect();
    const hit = pointer === null && areas.hit(point.x, point.y);
    const size = hit ? 25 : diameter()*rect.width/source.width;
    ring.textContent = hit ? hit.id : '';
    ring.classList.toggle('selecting', !!hit);
    ring.style.width = ring.style.height = size+'px';
    ring.style.left = (rect.left-parent.left+point.x*rect.width/source.width)+'px';
    ring.style.top = (rect.top-parent.top+point.y*rect.height/source.height)+'px';
    ring.hidden = false;
  }
  function locate(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x:(event.clientX-rect.left)/rect.width*source.width,
      y:(event.clientY-rect.top)/rect.height*source.height
    };
  }
  function start(point) {
    const created = areas.start(point,diameter());
    refresh();
    draw();
    return created;
  }
  canvas.addEventListener('pointerdown', event => {
    if (!active || !event.isPrimary || event.button !== 0) return;
    const point = locate(event);
    if (start(point)) {
      pointer = event.pointerId;
      canvas.setPointerCapture(pointer);
    }
    showPointer(point);
  });
  canvas.addEventListener('pointermove', event => {
    if (!active || !event.isPrimary) return;
    const point = locate(event);
    if (event.pointerId === pointer) {
      showSelection(areas.extend(point));
      draw();
    }
    showPointer(point);
  });
  function finish(event) {
    if (!active || !event.isPrimary) return;
    if (event.type === 'pointerup' && event.pointerId === pointer) {
      showSelection(areas.extend(locate(event)));
      draw();
    }
    clearPointer();
  }
  canvas.addEventListener('pointerup',finish);
  canvas.addEventListener('pointercancel',finish);
  canvas.addEventListener('lostpointercapture',finish);
  canvas.addEventListener('pointerleave', () => { if (active && pointer === null) clearPointer(); });
  canvas.addEventListener('blur', () => { if (active) clearPointer(); });
  canvas.addEventListener('keydown', event => {
    if (!active) return;
    const { width, height } = source;
    const point = position ?? {x:width/2, y:height/2};
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      start(point);
      showPointer(point);
      return;
    }
    const delta = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]}[event.key];
    if (!delta) return;
    event.preventDefault();
    const step = event.shiftKey ? 1 : Math.max(1,Math.min(width,height)*.025);
    showPointer({
      x:Math.max(0,Math.min(width-1,point.x+delta[0]*step)),
      y:Math.max(0,Math.min(height-1,point.y+delta[1]*step))
    });
  });

  brush.oninput = () => readout(brush);
  for (const slider of sliders) slider.oninput = () => {
    areas.update(slider.dataset.setting, Number(slider.value));
    readout(slider);
    draw();
  };
  list.onchange = () => {
    if (!list.value) areas.newArea();
    else areas.selected = areas.areas.get(Number(list.value));
    refresh();
  };
  $('smokyNew').onclick = () => { areas.newArea(); refresh(); };
  $('smokyShow').onclick = () => { showMask = !showMask; refresh(); };
  $('smokyDelete').onclick = () => { areas.remove(); refresh(); draw(); };
  $('smokyFreeze').onclick = () => { areas.toggleMotion(getPhase()); refresh(); draw(); };
  $('smokyVariation').onclick = () => {
    areas.selected.variation++;
    areas.writeSettings();
    draw();
  };
  $('smokyReset').onclick = () => { areas.reset(); refresh(); draw(); };
  return {load, activate, fit, get areas() { return areas; }};
}
