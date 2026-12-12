// The mask lives in source coordinates, independent of preview and encoder size.
(() => {
  const $ = id => document.getElementById(id);
  const view = $('protection'), overlay = view.getContext('2d');
  const mask = document.createElement('canvas'), brush = mask.getContext('2d');
  const history = [];
  let transparent = false;
  let source, last, editing = false, used = false;

  // Cut holes under protected transparent pixels when a stroke finishes.
  function updateCutout() {
    const image = used && transparent ? 'url(' + mask.toDataURL() + ')' : 'none';
    $('stage').style.setProperty('--protected-cutout', image);
  }
  function refresh() {
    if (!last) updateCutout();
    overlay.clearRect(0, 0, view.width, view.height);
    if (used) {
      overlay.drawImage(mask, 0, 0);
      overlay.globalCompositeOperation = 'source-in';
      overlay.drawImage(source, 0, 0);
      overlay.globalCompositeOperation = 'source-over';
      if (editing) {
        overlay.globalAlpha = .42;
        overlay.drawImage(mask, 0, 0);
        overlay.globalAlpha = 1;
      }
    }
    $('maskUndo').disabled = !history.length;
    $('maskClear').disabled = !used;
  }
  function edit(on) {
    editing = on;
    last = null;
    view.style.pointerEvents = on ? 'auto' : 'none';
    $('maskTools').hidden = !on;
    $('protect').textContent = on ? 'Done' : 'Protect areas';
    refresh();
  }
  function remember() {
    if (history.length >= 6) history.shift();
    history.push(used ? brush.getImageData(0, 0, mask.width, mask.height) : null);
  }
  function clear() {
    brush.clearRect(0, 0, mask.width, mask.height);
    used = false;
    refresh();
  }
  window.addEventListener('photo-flow:image-loaded', event => {
    source = event.detail.source;
    const pixels = event.detail.pixels;
    transparent = false;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] !== 255) { transparent = true; break; }
    }
    view.width = mask.width = source.width;
    view.height = mask.height = source.height;
    history.length = 0;
    used = false;
    $('protect').disabled = false;
    $('maskErase').checked = false;
    edit(false);
  });
  $('protect').onclick = () => edit(!editing);
  $('maskClear').onclick = () => { remember(); clear(); };
  $('maskUndo').onclick = () => {
    const previous = history.pop();
    if (!previous) return clear();
    brush.putImageData(previous, 0, 0);
    used = true;
    refresh();
  };
  function paint(event) {
    const rect = view.getBoundingClientRect();
    const scale = view.width / rect.width;
    const x = (event.clientX - rect.left) * scale;
    const y = (event.clientY - rect.top) * view.height / rect.height;
    brush.globalCompositeOperation = $('maskErase').checked ? 'destination-out' : 'source-over';
    brush.lineWidth = Number($('maskSize').value) * scale;
    brush.strokeStyle = '#00e3c3';
    brush.lineCap = 'round';
    brush.beginPath();
    if (last) {
      brush.moveTo(last.x, last.y);
      brush.lineTo(x, y);
      brush.stroke();
    } else {
      brush.fillStyle = brush.strokeStyle;
      brush.arc(x, y, brush.lineWidth / 2, 0, Math.PI * 2);
      brush.fill();
    }
    last = {x,y};
    used = true;
    refresh();
  }
  view.onpointerdown = event => {
    if (!editing || !event.isPrimary || event.button !== 0) return;
    view.setPointerCapture(event.pointerId);
    remember();
    paint(event);
  };
  view.onpointermove = event => {
    if (last && view.hasPointerCapture(event.pointerId)) paint(event);
  };
  view.onlostpointercapture = () => { last = null; updateCutout(); };
  view.addEventListener('pointermove', event => {
    const rect = $('stage').getBoundingClientRect();
    const cursor = $('cursor');
    cursor.hidden = false;
    cursor.style.left = (event.clientX - rect.left) + 'px';
    cursor.style.top = (event.clientY - rect.top) + 'px';
    cursor.style.width = cursor.style.height = $('maskSize').value + 'px';
  });
  view.onpointerleave = () => { $('cursor').hidden = true; };

  // Freeze protection for the entire export, excluding the editing tint.
  window.PhotoProtection = {
    snapshot() {
      if (!used) return null;
      const layer = document.createElement('canvas');
      layer.width = mask.width;
      layer.height = mask.height;
      const ctx = layer.getContext('2d');
      ctx.drawImage(mask, 0, 0);
      ctx.globalCompositeOperation = 'source-in';
      ctx.drawImage(source, 0, 0);
      let cutout;
      if (transparent) {
        cutout = mask.cloneNode();
        cutout.getContext('2d').drawImage(mask, 0, 0);
      }
      return {layer, cutout};
    },
    apply(ctx, protection) {
      if (!protection) return;
      const {width, height} = ctx.canvas;
      ctx.save();
      ctx.resetTransform();
      ctx.globalAlpha = 1;
      if (protection.cutout) {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.drawImage(protection.cutout, 0, 0, width, height);
        ctx.globalCompositeOperation = 'lighter';
      }
      ctx.drawImage(protection.layer, 0, 0, width, height);
      ctx.restore();
    },
    composite(frame, layer) {
      if (!layer) return frame;
      const result = new OffscreenCanvas(frame.width, frame.height);
      const ctx = result.getContext('2d');
      ctx.drawImage(frame, 0, 0);
      this.apply(ctx, layer);
      return result;
    }
  };
})();
