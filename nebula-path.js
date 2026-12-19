// A layer stores brush strokes in photo coordinates. Its colors and folds can
// change without repeatedly distorting the result of a previous render.
function createNebulaPath({ gl, canvas, program, makeTexture, bindTarget, copyTexture }) {
  const $ = id => document.getElementById(id);
  const overlay = $('nebulaOverlay'), guides = overlay.getContext('2d');
  const mask = document.createElement('canvas'), paint = mask.getContext('2d');
  const actions = [];
  const colors = ['nebulaDeep', 'nebulaBody', 'nebulaLight', 'nebulaMist'].map($);
  const palettes = {
    reef: ['#031527', '#0e838e', '#ffda79', '#63e898'],
    aurora: ['#21134b', '#7755da', '#8ff9ff', '#ff79cc'],
    ember: ['#360719', '#de4926', '#ffec9a', '#ff9049'],
    pearl: ['#171b2d', '#62759a', '#fff1da', '#7fbdf4']
  };
  const hints = {
    path: $('nebulaHint').textContent,
    area: 'Paint where the effect is allowed. Switch to Path to draw the flow through your selection.',
    erase: 'Brush away the effect. Use Area to paint it back, or clear the mask to reveal the full paths.'
  };
  let tool = 'path', drawing, seed = 1, dirty = false, maskDirty = false;
  let shader, maskTexture, rendered = 0;
  const paths = () => actions.filter(action => action.tool === 'path');
  function masked() {
    const last = actions.findLast(action => action.tool !== 'path');
    return !!last && last.tool !== 'clear';
  }

  function trace(ctx, stroke, fill) {
    const [first] = stroke.points;
    ctx.beginPath();
    if (fill && stroke.points.length === 1) {
      ctx.arc(first.x, first.y, stroke.radius, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.moveTo(first.x, first.y);
      for (const p of stroke.points) ctx.lineTo(p.x, p.y);
      ctx.lineWidth = fill ? stroke.radius * 2 : canvas.width / canvas.clientWidth * 1.5;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.stroke();
    }
  }

  function buildMask() {
    mask.width = canvas.width;
    mask.height = canvas.height;
    paint.setTransform(1, 0, 0, -1, 0, canvas.height);
    paint.strokeStyle = paint.fillStyle = '#37e4c5';
    const start = actions.findLastIndex(action => action.tool === 'clear') + 1;
    let first = true;
    for (const stroke of actions.slice(start)) {
      if (stroke.tool === 'path') continue;
      // An eraser can cut into a trail even before an area has been painted.
      if (first && stroke.tool === 'erase') paint.fillRect(0, 0, mask.width, mask.height);
      first = false;
      paint.globalCompositeOperation = stroke.tool === 'erase' ? 'destination-out' : 'source-over';
      trace(paint, stroke, true);
    }
    if (first) {
      if (maskTexture) gl.deleteTexture(maskTexture);
      maskTexture = undefined;
    } else maskTexture = makeTexture(mask, maskTexture);
    maskDirty = false;
  }

  function showGuides() {
    // A quick tap may finish before the next frame creates its selection.
    if (maskDirty) return;
    const show = $('nebulaGuides').ariaPressed === 'true';
    const strokes = paths();
    overlay.hidden = !actions.length || !(show || (drawing && tool !== 'path') || (!strokes.length && masked()));
    if (overlay.hidden) return;
    overlay.width = canvas.width;
    overlay.height = canvas.height;
    guides.globalAlpha = .32;
    if (masked()) guides.drawImage(mask, 0, 0);
    guides.setTransform(1, 0, 0, -1, 0, canvas.height);
    if (!show) return;
    if (!masked()) {
      guides.fillStyle = guides.strokeStyle = '#37e4c5';
      for (const stroke of strokes) trace(guides, stroke, true);
    }
    const unit = canvas.width / canvas.clientWidth;
    guides.globalAlpha = 1;
    guides.strokeStyle = guides.fillStyle = '#efffb6';
    guides.shadowColor = '#05111c';
    guides.shadowBlur = unit * 3;
    for (const stroke of strokes) {
      trace(guides, stroke, false);
      const end = stroke.points.at(-1), prev = stroke.points.at(-2);
      guides.beginPath();
      if (prev) {
        const angle = Math.atan2(end.y - prev.y, end.x - prev.x);
        guides.moveTo(end.x, end.y);
        for (const offset of [-.48, .48]) guides.lineTo(end.x - 11 * unit * Math.cos(angle + offset), end.y - 11 * unit * Math.sin(angle + offset));
      } else guides.arc(end.x, end.y, 3 * unit, 0, Math.PI * 2);
      guides.fill();
    }
  }

  function changeTool(next) {
    tool = next;
    for (const button of document.querySelectorAll('[data-nebula]')) button.ariaPressed = String(button.dataset.nebula === tool);
    $('nebulaHint').textContent = hints[tool];
  }
  function changed(maskChanged = false, extending = false) {
    if (!extending) rendered = 0;
    dirty = true;
    maskDirty ||= maskChanged;
    $('nebulaClear').disabled = !masked();
    $('nebulaKeep').disabled = !actions.some(action => action.tool === 'path');
  }
  function begin(point, radius) {
    drawing = { tool, radius, points: [{ ...point, length: 0 }],
      minX: point.x, minY: point.y, maxX: point.x, maxY: point.y };
    actions.push(drawing);
    changed(tool !== 'path', tool === 'path');
  }
  function move(point) {
    if (!drawing) return;
    const last = drawing.points.at(-1);
    const distance = Math.hypot(point.x - last.x, point.y - last.y);
    if (distance < .25) return;
    drawing.points.push({ ...point, length: last.length + distance });
    drawing.minX = Math.min(drawing.minX, point.x);
    drawing.minY = Math.min(drawing.minY, point.y);
    drawing.maxX = Math.max(drawing.maxX, point.x);
    drawing.maxY = Math.max(drawing.maxY, point.y);
    changed(drawing.tool !== 'path', drawing.tool === 'path');
  }
  function end() {
    drawing = null;
    showGuides();
  }
  function undo() {
    drawing = null;
    actions.pop();
    changed(true);
    return actions.length > 0;
  }
  function clear() {
    drawing = null;
    actions.length = 0;
    if (maskTexture) gl.deleteTexture(maskTexture);
    maskTexture = undefined;
    rendered = 0;
    mask.width = overlay.width = 0;
    overlay.hidden = true;
    $('nebulaGuides').ariaPressed = 'false';
    $('nebulaClear').disabled = $('nebulaKeep').disabled = true;
    dirty = maskDirty = false;
    changeTool('path');
  }
  function example() {
    // Normalized strokes on the sample portrait, editable just like a hand-drawn path.
    function trail(radius, points) {
      const [start, ...rest] = points.map(([x,y]) => ({x: x * canvas.width, y: (1-y) * canvas.height}));
      begin(start, radius * canvas.width);
      for (const point of rest) move(point);
      end();
    }
    trail(.152, [[.57,.437],[.613,.425],[.65,.41],[.696,.404],[.739,.407],[.78,.412],
      [.816,.407],[.861,.378],[.89,.343],[.922,.295],[.96,.273],[.99,.267]]);
    trail(.08, [[.603,.54],[.63,.555],[.69,.572],[.74,.586],[.797,.578],[.843,.552],
      [.885,.511],[.944,.49],[.98,.486]]);
  }
  for (const button of document.querySelectorAll('[data-nebula]')) button.onclick = () => changeTool(button.dataset.nebula);
  $('nebulaGuides').onclick = event => {
    const button = event.currentTarget;
    button.ariaPressed = String(button.ariaPressed !== 'true');
    showGuides();
  };
  $('nebulaClear').onclick = () => { actions.push({tool:'clear'}); changed(true); };
  $('nebulaVary').onclick = () => { seed++; changed(); };
  $('nebulaPalette').onchange = () => {
    const palette = palettes[$('nebulaPalette').value];
    colors.forEach((input, i) => { input.value = palette[i]; });
    changed();
  };
  $('nebulaPalette').onchange();
  for (const input of colors) input.oninput = () => { $('nebulaPalette').value = 'custom'; changed(); };
  $('strength').addEventListener('input', () => changed());
  for (const id of ['nebulaTint', 'nebulaCurl', 'nebulaGlow']) {
    $(id).addEventListener('input', () => {
      $(id + 'Value').value = $(id).value + '%';
      changed();
    });
  }

  // Preserve arc length even when pointer events bunch up or a pen moves fast.
  function route(points) {
    const count = Math.min(96, points.length);
    const result = new Float32Array(count * 3);
    let i = 0;
    for (let k = 0; k < count; k++) {
      const length = count === points.length ? points[k].length : points.at(-1).length * k / (count - 1);
      while (i + 1 < points.length && points[i + 1].length < length) i++;
      const a = points[i], b = points[i + 1] || a;
      const t = a === b ? 0 : (length - a.length) / (b.length - a.length);
      result.set([a.x + (b.x-a.x)*t, a.y + (b.y-a.y)*t, length], k*3);
    }
    return result;
  }

  function render(base, textures, active) {
    if (maskDirty) buildMask();
    showGuides();
    const strokes = paths();
    dirty = false;
    if (!strokes.length) {
      copyTexture(base, textures[active]);
      return active;
    }
    shader ??= program(nebulaPathShader);
    gl.useProgram(shader);
    const uniform = name => gl.getUniformLocation(shader, name);
    function texture(slot, name, image) {
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.bindTexture(gl.TEXTURE_2D, image);
      gl.uniform1i(uniform(name), slot);
    }
    texture(1, 'photo', base);
    texture(2, 'mask', maskTexture || base);
    gl.uniform1i(uniform('masked'), maskTexture ? 1 : 0);
    gl.uniform2f(uniform('resolution'), canvas.width, canvas.height);
    gl.uniform1f(uniform('strength'), $('strength').valueAsNumber / 100);
    gl.uniform1f(uniform('tint'), $('nebulaTint').valueAsNumber / 100);
    gl.uniform1f(uniform('curl'), $('nebulaCurl').valueAsNumber / 100);
    gl.uniform1f(uniform('glow'), $('nebulaGlow').valueAsNumber / 100);
    colors.forEach((input, i) => {
      const rgb = input.value.slice(1).match(/../g).map(part => parseInt(part, 16) / 255);
      gl.uniform3fv(uniform('palette[' + i + ']'), rgb);
    });
    // The other texture holds the layer before the last stroke. While dragging,
    // update just that stroke. Edits to the mask or palette invalidate both.
    const startIndex = Math.min(rendered, strokes.length - 1);
    if (startIndex && rendered === strokes.length) active = 1 - active;
    let previous = startIndex ? textures[active] : base;
    for (let index = startIndex; index < strokes.length; index++) {
      const {points, radius, minX, minY, maxX, maxY} = strokes[index];
      const knots = route(points);
      const start = points[0], end = points.at(-1);
      const axis = points.find(p => p.length >= radius * .35) || end;
      const angle = Math.atan2(axis.y - start.y, axis.x - start.x);
      gl.uniform4f(uniform('bounds'), minX - radius, minY - radius, maxX + radius, maxY + radius);
      gl.uniform2f(uniform('axis'), Math.cos(angle), Math.sin(angle));
      gl.uniform1f(uniform('radius'), radius);
      gl.uniform1f(uniform('seed'), seed + index * 2.37);
      gl.uniform1i(uniform('count'), knots.length / 3);
      gl.uniform3fv(uniform('curve[0]'), knots);
      texture(0, 'previous', previous);
      active = 1 - active;
      previous = textures[active];
      bindTarget(previous);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    rendered = strokes.length;
    return active;
  }
  return {begin, move, end, undo, clear, render, example,
    get hasPaths() { return paths().length > 0; },
    get editing() { return actions.length > 0; },
    get dirty() { return dirty && actions.length > 0; }
  };
}

const nebulaPathShader = `#version 300 es
precision highp float;
uniform sampler2D previous, photo, mask;
uniform bool masked;
uniform vec2 resolution, axis;
uniform vec4 bounds;
uniform vec3 curve[96], palette[4];
uniform int count;
uniform float radius, seed, strength, tint, curl, glow;
out vec4 fragColor;

float light(vec3 c) { return dot(c, vec3(.2126,.7152,.0722)); }
vec2 turn(vec2 p, float angle) {
  float c = cos(angle), s = sin(angle);
  return mat2(c,s,-s,c) * p;
}
vec2 vortex(vec2 p, vec2 center, float amount, float spread) {
  vec2 d = p - center;
  return center + turn(d, amount * exp(-spread * dot(d,d)));
}

// Use the nearest segment for the brush footprint. Blend nearby projections
// for the flow so that a change of direction doesn't cut the marbling in two.
vec3 pathFrame(vec2 p) {
  float best = radius * radius, total = 0.;
  vec2 flow = vec2(0.);
  for (int i = 1; i < count; ++i) {
    vec3 a = curve[i-1], b = curve[i];
    vec2 v = b.xy - a.xy;
    float t = clamp(dot(p - a.xy,v) / max(.00001,dot(v,v)), 0., 1.);
    vec2 delta = p - (a.xy + v*t);
    float d = dot(delta,delta);
    best = min(best,d);
    float len = max(.00001, length(v));
    vec2 tangent = v / len;
    float w = 1. / (.13 + d / (radius * radius));
    w *= w;
    w *= w * min(len / radius, .4);
    flow += w * vec2(mix(a.z,b.z,t) + dot(delta,tangent),
                     dot(delta,vec2(-tangent.y,tangent.x)));
    total += w;
  }
  return vec3(flow / max(total,.000001), sqrt(best)) / radius;
}

void main() {
  vec2 p = gl_FragCoord.xy;
  vec4 base = texelFetch(previous, ivec2(p), 0);
  fragColor = base;
  if (any(lessThan(p,bounds.xy)) || any(greaterThan(p,bounds.zw))) return;
  float coverage = masked ? texelFetch(mask, ivec2(p), 0).a : 1.;
  if (coverage < .001) return;
  vec2 origin = curve[0].xy;
  float extent = curve[count-1].z / radius;
  vec2 local = (p - origin) / radius;
  vec3 frame = count == 1 ? vec3(local, length(local)) : pathFrame(p);
  if (frame.z >= 1.) return;
  float stroke = smoothstep(.08, .7, extent);
  float t = mix(.36, clamp(frame.x / max(extent,.01), 0.,1.), stroke);
  float tail = smoothstep(.32,.94,t);
  float onset = mix(1., smoothstep(-.13,.27,frame.x), stroke);
  float margin = (1.-smoothstep(.68,1.,frame.z)) * (1.-smoothstep(.77,1.,t));
  float amount = coverage * margin * onset * (1.-pow(1.-strength,3.5));
  if (amount < .001) return;

  vec2 q = frame.xy;
  float phase = seed * 1.73;
  float twist = (.06 + 1.34 * curl) * onset;
  vec2 f = q;
  f.y += twist * .17 * sin(3.1*q.x + phase);
  float drift = sin((seed-1.) * 2.2);
  f = vortex(f, vec2((.32+.07*drift)*extent,.19-.22*drift), (3.6+drift)*twist, 4.1);
  f = vortex(f, vec2((.51-.04*drift)*extent,-.31), -3.9*twist, 6.2);
  f = vortex(f, vec2(.65*extent,.23+.16*drift), (3.3-drift)*twist, 8.);
  vec2 plume = f;
  // Successive shears fold a broad plume into thin filaments.
  float scale = 1., bend = twist;
  for (int i = 0; i < 6; i++) {
    vec2 v = f * scale;
    f.y += bend * (.235 * sin(v.x*3.4 + phase) * cos(v.y*3.1 - phase)
                      + .125 * sin(v.x*2.2 + v.y*2.6)) / scale;
    f.x += bend * .29 * cos(f.y*scale*3.7 + v.x*1.4 + phase) / scale;
    if (i == 1) plume = f;
    scale *= 2.05;
    bend *= .9;
    phase += 2.23;
  }

  // Pull a cross-section of the unmodified subject around each fold.
  vec2 side = vec2(-axis.y, axis.x);
  float u = .27 * (1. - exp(-max(q.x,0.))) + (f.x-q.x)*.57;
  vec2 sampleAt = origin + radius * (axis * mix(f.x,u,stroke) + side * f.y);
  vec2 uv = mix(p,sampleAt,onset) / resolution;
  vec2 spread = side * (.023+.045*tail) * radius / resolution;
  vec4 ink = texture(photo,uv);
  vec4 haze = .5 * (texture(photo,uv + spread) + texture(photo,uv - spread));
  float edge = abs(light(ink.rgb) - light(haze.rgb));
  float vein = f.y * 8.2 + (f.x-q.x)*3.6 + sin(f.x * 3. + seed) * .74;
  float field = .5 + .5*cos(vein);
  float fine = pow(.5+.5*cos(vein*4.6+f.x*3.), 7.);
  float rim = pow(field, 30.);
  float foil = pow(.5 + .5*cos(vein*2.1 + .9*sin(f.x*5.)), 16.);
  float tone = clamp(.48 * light(ink.rgb) + .34 * field + .09 * fine + edge*.8, 0.,1.);
  vec3 color = mix(palette[0],palette[1],smoothstep(.17,.57,tone));
  color = mix(color,palette[2],smoothstep(.53,.85,tone+.065*rim+.12*foil));
  vec3 source = mix(ink.rgb,haze.rgb,tail*.6);
  color = mix(source, color, tint * (.4+.6*onset));
  vec3 shine = mix(haze.rgb,palette[2],tint);
  color += glow * (shine + .23) * (.46 * rim + .21 * fine + .3 * foil + 1.3 * edge);
  float width = abs(f.y) * (1. + tail * .95);
  float body = 1. - smoothstep(.39,.9,width);
  float whorl = .5 + .5 * cos(plume.y * 13. - plume.x * 1.6);
  float wisps = (.04 + .16 * whorl + .39 * rim + .09 * fine + .18*foil) * body;
  float pigment = mix(body, wisps, tail) * ink.a;
  float mist = (1. - smoothstep(.08,1.,abs(plume.y))) * (.11+.24*whorl+.4*pow(whorl,5.));
  mist *= glow * (.36 + tail*1.4) * max(haze.a,ink.a);
  vec3 mistColor = mix(haze.rgb,palette[3],tint);
  float opacity = (pigment + (1.-pigment)*mist) * amount;
  vec3 rgb = (color * pigment + mistColor * mist * (1.-pigment)) * amount;
  float alpha = opacity + base.a * (1.-opacity);
  fragColor = vec4((rgb + base.rgb * base.a * (1.-opacity)) / max(.0001,alpha),alpha);
}`;
