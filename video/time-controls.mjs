import { timeEffects, isTimeEffect, timeSettings, timeSize, historyRange } from './time-effects.mjs';
import { TimeRenderer, timePLY } from './time-renderer.mjs';
import { runColmapJob } from './colmap-client.mjs';
import { defaultColmapPreset } from './colmap-presets.mjs';

const $ = id => document.getElementById(id);

export function mountTimeControls(getMedia, status, download, pauseForSnapshot) {
  const picker = $('videoEffect'), canvas = $('timeCanvas'), panel = $('timeSettings');
  const cursor = document.createElement('div');
  cursor.className = 'cursor';
  cursor.hidden = true;
  canvas.after(cursor);
  const group = document.createElement('optgroup');
  group.label = 'Time effects';
  for (const [name, info] of Object.entries(timeEffects)) group.append(new Option(info.label, name));
  picker.insertBefore(group, picker.options[1]);

  const saved = new Map();
  let name, params, renderer, decodedTime, pending, drag, model, build, registered = false;
  let dirtyBrush = false, playing = false;
  let modelView, modelTime;
  const mask = document.createElement('canvas'), paint = mask.getContext('2d');
  const strokes = [];
  const active = () => isTimeEffect(picker.value);
  const cloud = () => name === '4d-photography';
  const painted = () => name === 'temporal-paint';
  const withModel = () => cloud() && registered;
  const defaults = () => timeSettings(name, withModel() ? {yaw:0,pitch:0,zoom:1.1,size:3.5,mode:1} : {});
  const size = () => timeSize(getMedia().width, getMedia().height);

  function repaint() {
    if (!renderer || !name) return;
    if (painted() && dirtyBrush) {
      renderer.setBrush(mask);
      dirtyBrush = false;
    }
    renderer.render(params);
    $('timeSavePLY').disabled = !renderer.history.frames.length;
  }
  function brushLabels() {
    $('paintDelayValue').value = ($('paintDelay').valueAsNumber*params.span/100).toFixed(2)+' s';
    $('paintWidthValue').value = $('paintWidth').value+' px';
  }
  function labels() {
    const controls = timeEffects[name].controls;
    for (const [key, def] of Object.entries(controls)) {
      const input = $('time-'+key);
      input.value = params[key];
      if (!def.choices) $('time-'+key+'-value').value = Number(input.value) + def.unit;
      input.parentElement.hidden = (withModel() && ['depth','threshold','background','poses'].includes(key)) ||
        (key === 'fade' && params.mode === 3);
    }
    if (painted()) brushLabels();
    if (cloud()) {
      $('timeIsolate').hidden = registered;
      $('timeIsolate').ariaPressed = String(params.background === 0);
      $('timeSwitch').hidden = !model;
      $('timeSwitch').textContent = registered ? 'Use time as depth' : 'Use reconstructed depth';
    }
    $('timeHint').textContent = withModel() ? 'COLMAP depth · Slice registered landmarks by their observation times. Drag to rotate and scroll to zoom.' : timeEffects[name].help;
  }

  function mount() {
    const def = timeEffects[name];
    panel.replaceChildren();
    for (const [key, spec] of Object.entries(def.controls)) {
      const row = document.createElement('div');
      const label = document.createElement('label');
      label.textContent = spec.label;
      label.className = 'slider-label';
      const input = document.createElement(spec.choices ? 'select' : 'input');
      input.id = label.htmlFor = 'time-'+key;
      if (spec.choices) {
        spec.choices.forEach((text, i) => input.add(new Option(text, i)));
      } else {
        const out = document.createElement('output');
        out.id = input.id+'-value';
        label.append(out);
        Object.assign(input, { type:'range', min:spec.min, max:spec.max, step:spec.step });
      }
      input.oninput = () => {
        params[key] = Number(input.value);
        labels();
        repaint();
      };
      row.append(label, input);
      panel.append(row);
    }
    canvas.classList.toggle('orbit', !!def.orbit);
    canvas.classList.toggle('place', painted() || name === 'temporal-fractal');
    canvas.ariaLabel = def.label + (def.orbit ? '. Drag or use arrows to rotate, scroll to zoom. Home resets the camera.' : ' preview');
    $('timeBrush').hidden = !painted();
    $('timeCloud').hidden = !cloud();
    labels();
  }

  function cancelSeek() {
    pending?.abort();
    pending = null;
  }
  function sync() {
    const next = active() ? picker.value : null;
    canvas.parentElement.classList.toggle('time-active', !!next);
    $('timeControls').hidden = !next;
    canvas.hidden = !next || !getMedia()?.width;
    $('timePreview').disabled = !getMedia()?.width;
    $('timeBuild').disabled = !getMedia()?.width || !!build;
    if (next !== name) {
      cursor.hidden = true;
      drag = null;
      build?.abort();
      cancelSeek();
      name = next;
      playing = false;
      if (!name) {
        renderer?.dispose();
        renderer = null;
        decodedTime = null;
        canvas.width = canvas.height = 0;
        return;
      }
      if (!saved.has(name)) saved.set(name, timeSettings(name));
      params = withModel() ? modelView : saved.get(name);
      mount();
      dirtyBrush = true;
      renderer?.setModel(withModel() ? model : null);
      if (getMedia()?.width) status(timeEffects[name].label + ' · Sampling recent frames…');
    }
    if (name && !renderer && getMedia()?.width) {
      const {width,height} = size();
      $('timeSize').textContent = 'Effect output · '+width+' × '+height+' px · 24 fps';
      renderer = new TimeRenderer(canvas,width,height);
      if (mask.width !== width || mask.height !== height) {
        mask.width = width;
        mask.height = height;
      }
      dirtyBrush = true;
      renderer.setModel(withModel() ? model : null);
    }
  }
  function clearBrush() {
    strokes.length = 0;
    paint.clearRect(0,0,mask.width,mask.height);
    $('paintUndo').disabled = $('paintClear').disabled = true;
    dirtyBrush = true;
  }
  function resetMedia() {
    cancelSeek();
    build?.abort();
    renderer?.dispose();
    renderer = decodedTime = drag = model = null;
    registered = playing = false;
    if (name) {
      params = saved.get(name);
      labels();
    }
    canvas.hidden = true;
    cursor.hidden = true;
    $('timeSize').textContent = '';
    canvas.width = canvas.height = 0;
    $('timeSavePLY').disabled = $('timeBuild').disabled = $('timePreview').disabled = true;
    $('timeModelStatus').textContent = '';
    $('paintErase').ariaPressed = 'false';
    clearBrush();
  }

  function live(source, time) {
    if (!renderer) return;
    cancelSeek();
    if (!playing) status(timeEffects[name].label + ' · Playing');
    playing = true;
    decodedTime = null;
    renderer.capture(source, time);
    repaint();
  }

  async function seek(time) {
    const media = getMedia();
    if (!renderer || !media) return false;
    playing = false;
    cancelSeek();
    const controller = pending = new AbortController();
    const {signal} = controller;
    const options = historyRange(time, media.duration, canvas.width, canvas.height);
    try {
      if (decodedTime !== time) {
        if (options.count === 1) {
          const source = await media.frameAt(options.end);
          if (signal.aborted) return false;
          renderer.history.frames.length = 0;
          renderer.capture(source, options.end);
        } else {
          const result = await media.worker.request('sampleRange', {options}, null, signal);
          if (signal.aborted) return false;
          renderer.load(result);
        }
        decodedTime = time;
      }
      repaint();
      const hint = time < .05 ? ' Play or choose Preview motion to see earlier frames.' : '';
      status(timeEffects[name].label+' frame at '+time.toFixed(2)+' s.'+hint);
      return true;
    } finally { if (pending === controller) pending = null; }
  }

  // Map the pointer through object-fit:contain, including letterboxing on
  // portrait clips. Store brush paths in working pixels for deterministic undo.
  function point(event) {
    const box = canvas.getBoundingClientRect();
    const k = Math.min(box.width/canvas.width, box.height/canvas.height);
    if (painted()) {
      const parent = canvas.parentElement.getBoundingClientRect();
      cursor.hidden = false;
      cursor.style.left = event.clientX-parent.x+'px';
      cursor.style.top = event.clientY-parent.y+'px';
      cursor.style.width = cursor.style.height = $('paintWidth').valueAsNumber*k+'px';
    }
    return {x:canvas.width/2+(event.clientX-box.x-box.width/2)/k, y:canvas.height/2+(event.clientY-box.y-box.height/2)/k};
  }
  function strokeSegment(stroke, i) {
    const b = stroke.points[i], a = stroke.points[i-1] || b;
    const level = p => Math.round(255 * stroke.delay * (stroke.advance ? Math.max(0, 1-p.length/(canvas.width*.5)) : 1));
    const color = p => 'rgb('+level(p)+',0,0)';
    paint.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over';
    paint.beginPath();
    if (i===0) {
      paint.arc(b.x,b.y,stroke.width/2,0,2*Math.PI);
      paint.fillStyle=color(b);
      paint.fill();
    } else {
      const gradient = paint.createLinearGradient(a.x,a.y,b.x,b.y);
      gradient.addColorStop(0,color(a));
      gradient.addColorStop(1,color(b));
      paint.strokeStyle=gradient;
      paint.lineCap='round';
      paint.lineWidth=stroke.width;
      paint.moveTo(a.x,a.y);
      paint.lineTo(b.x,b.y);
      paint.stroke();
    }
    dirtyBrush = true;
  }
  function rotate(dx,dy) {
    params.yaw += dx;
    params.pitch = Math.max(-1.56,Math.min(1.56,params.pitch+dy));
    repaint();
  }
  function interact(event) {
    if (!renderer || (!drag && !painted())) return;
    const p=point(event);
    if (event.pointerId !== drag?.id) return;
    if (painted()) {
      const stroke=strokes.at(-1);
      const last=stroke.points.at(-1);
      const distance=last ? Math.hypot(p.x-last.x,p.y-last.y) : 0;
      if (last && distance < .25) return;
      stroke.points.push({...p,length:(last?.length || 0)+distance});
      strokeSegment(stroke,stroke.points.length-1);
      repaint();
    } else if (name === 'temporal-fractal') {
      params.x=Math.min(1,Math.max(0,p.x/canvas.width));
      params.y=Math.min(1,Math.max(0,p.y/canvas.height));
      repaint();
    } else if (timeEffects[name].orbit) {
      rotate((event.clientX-drag.x)*.008,(event.clientY-drag.y)*.008);
    }
    drag.x=event.clientX;
    drag.y=event.clientY;
  }
  canvas.onpointerdown = event => {
    if (!renderer || !event.isPrimary || event.button!==0 || drag) return;
    const p=point(event);
    if (p.x<0 || p.x>canvas.width || p.y<0 || p.y>canvas.height) return;
    canvas.setPointerCapture(event.pointerId);
    drag = {id:event.pointerId,x:event.clientX,y:event.clientY};
    if (painted()) {
      strokes.push({points:[],width:$('paintWidth').valueAsNumber,delay:$('paintDelay').valueAsNumber/100,
        advance:$('paintAdvance').checked,erase:$('paintErase').ariaPressed==='true'});
      $('paintUndo').disabled = $('paintClear').disabled = false;
    }
    interact(event);
  };
  canvas.onpointermove = interact;
  canvas.onpointerleave = () => {cursor.hidden=true;};
  canvas.onpointerup = event => {
    if (event.pointerId !== drag?.id) return;
    interact(event);
    drag=null;
  };
  canvas.onpointercancel = canvas.onlostpointercapture = event => {
    if (event.pointerId === drag?.id) drag=null;
  };
  canvas.onwheel = event => {
    if (!renderer || !timeEffects[name].orbit) return;
    event.preventDefault();
    params.zoom=Math.min(6,Math.max(.25,params.zoom*Math.exp(-.0012*event.deltaY)));
    repaint();
  };
  canvas.onkeydown = event => {
    if (!renderer || !timeEffects[name].orbit) return;
    const keys = { ArrowLeft:[-.1,0], ArrowRight:[.1,0], ArrowUp:[0,-.1], ArrowDown:[0,.1] };
    if (event.key === 'Home') {
      const {yaw,pitch,zoom} = timeSettings(name);
      Object.assign(params,{yaw,pitch,zoom});
      repaint();
    } else if (keys[event.key]) rotate(...keys[event.key]);
    else return;
    event.preventDefault();
  };
  $('paintDelay').oninput = $('paintWidth').oninput = brushLabels;
  $('paintErase').onclick = () => { $('paintErase').ariaPressed = String($('paintErase').ariaPressed !== 'true'); };
  $('paintClear').onclick = () => { clearBrush(); repaint(); };
  $('paintUndo').onclick = () => {
    strokes.pop();
    paint.clearRect(0,0,mask.width,mask.height);
    for (const stroke of strokes) stroke.points.forEach((_,i)=>strokeSegment(stroke,i));
    $('paintUndo').disabled = $('paintClear').disabled = !strokes.length;
    dirtyBrush = true;
    repaint();
  };
  $('timeReset').onclick = () => {
    Object.assign(params,defaults());
    labels();
    repaint();
  };
  function jump(t) {
    $('videoTimeline').value = t;
    $('videoTimeline').dispatchEvent(new Event('input'));
  }
  $('timePreview').onclick = () => jump(withModel() ? modelTime : Math.min(getMedia().duration*.8,params.span+.1));

  $('timeIsolate').onclick = () => {
    params.background = params.background > 0 ? 0 : 40;
    labels();
    repaint();
  };
  $('timeSavePLY').onclick = async () => {
    try {
      if (!await seek(pauseForSnapshot()) || !cloud()) return;
      const points = renderer.render(params,true);
      download(timePLY(points),'photo-flow-4d.ply');
      status('Saved 4D Photography points with timestamps in seconds.');
    } catch (error) { if (error.name!=='AbortError') status(error.message,true); }
  };
  function showModel(enabled) {
    registered=enabled;
    if (enabled && !modelView) modelView=defaults();
    params = enabled ? modelView : saved.get(name);
    renderer.setModel(registered ? model : null);
    labels();
    repaint();
  }
  $('timeSwitch').onclick = () => showModel(!registered);
  $('timeStop').onclick = () => build?.abort();
  $('timeBuild').onclick = async () => {
    const media = getMedia(), start=$('timeStart').valueAsNumber, end=$('timeEnd').valueAsNumber;
    if (!media || build) return;
    if (!(start>=0 && end>start && end<=media.duration)) {
      status('Choose a valid interval inside the clip.',true);
      return;
    }
    const controller=build=new AbortController();
    $('timeBuild').disabled = true;
    $('timeStop').disabled = false;
    const note = message => { $('timeModelStatus').textContent = message; };
    note('Sending this clip to local COLMAP…');
    try {
      const {result,message} = await runColmapJob('sparse',{start,end,preset:defaultColmapPreset},media.file,controller.signal,note,'time');
      const data = new Float32Array(await result.arrayBuffer());
      if (controller.signal.aborted) return;
      model = data;
      modelView = null;
      modelTime = (start+end)/2;
      note(message+' '+(data.length/8).toLocaleString()+' timed landmarks. Only the reconstructed interval contains points.');
      showModel(true);
      jump(modelTime);
    } catch(error) {
      if (media===getMedia()) note(controller.signal.aborted ? 'Reconstruction stopped.' : error.message);
    } finally {
      if (build===controller) {
        build=null;
        $('timeStop').disabled=true;
        $('timeBuild').disabled=!getMedia()?.width;
      }
    }
  };

  function snapshot() {
    const effect = {...params};
    if (withModel()) effect.model=model;
    if (painted() && strokes.length) {
      effect.brush=new Uint8Array(paint.getImageData(0,0,mask.width,mask.height).data.buffer);
    }
    return effect;
  }
  return {active, sync, seek, cancelSeek, live, resetMedia, snapshot};
}
