// Time is measured in seconds. The preview and the export worker share this
// catalog so a change of effect never inherits unrelated slider values.
export const FPS = 24;
export const CAPACITY = 37; // current frame + 1.5 s at export cadence
const range = (label, value, min = 0, max = 100, step = 1, unit = '%') => ({ label, value, min, max, step, unit });
const choice = (label, values) => ({ label, choices: values, value: 0 });
const span = value => range('Time window', value, .05, 1.5, .01, ' s');
const angle = range('Trail direction', 180, 0, 360, 1, '°');
const threshold = range('Motion threshold', 7, 0, 45);
const strength = range('Effect mix', 90);
export const timeEffects = {
  'temporal-long-exposure': {
    label: 'Temporal Long Exposure',
    help: 'Accumulate light from earlier frames. Try Average for soft movement or Lighten for night traffic.',
    controls: {
      mode: choice('Blend', ['Average', 'Lighten', 'Add light', 'Median', 'Motion weighted']),
      span: { ...span(.55), label: 'Shutter' }, fade: range('Trail fade', 15), strength
    }
  },
  'temporal-fractal': {
    label: 'Temporal Fractal',
    help: 'Click or drag to place the center of the spiral on your subject. Earlier poses fold into smaller curls.',
    controls: {
      mode: choice('Palette', ['Source colors','Ember','Aurora']), span: span(1.15), levels: range('Recursion', 5, 1, 8, 1, ''),
      twist: range('Curl', 64), spread: range('Reach', 68), angle, threshold, strength
    }
  },
  'temporal-decay': {
    label: 'Temporal Decay',
    help: 'Break movement into drifting particles. Aim the trail away from the direction of travel.',
    controls: {
      span: span(1.14), erosion: range('Dissolve', 65), drift: range('Drift', 78),
      scatter: range('Scatter', 58), size: range('Particle size', 2.75, .5, 6, .25, ' px'), angle, threshold
    }
  },
  'motion-topography': {
    label: 'Motion Topography', orbit: true,
    help: 'Motion lifts the surface into ridges. Drag to rotate and scroll to zoom.',
    controls: {
      mode: choice('Surface', ['Thermal', 'Original colors', 'Glacier']),
      span: span(.75), relief: range('Height', 65), lines: range('Contour lines', 32, 0, 80, 1, ''),
      smoothing: range('Smoothing', 50), threshold
    }
  },
  'temporal-paint': {
    label: 'Temporal Paint',
    help: 'Paint over the preview to reveal earlier frames. Each stroke keeps its own delay as the video plays.',
    controls: {
      mode: choice('Coverage', ['Full canvas', 'Brush only']),
      span: span(1.1),
      bristle: range('Stroke length', 53), texture: range('Raised paint', 66), strength: range('Paint mix', 94)
    }
  },
  '4d-photography': {
    label: '4D Photography', orbit: true,
    help: 'Moving points are stacked from back to front in time. Drag to rotate and scroll to zoom.',
    controls: {
      mode: choice('Color', ['Time gradient', 'Source colors']),
      span: span(1.5), poses: range('Poses', 7, 2, CAPACITY, 1, ''), depth: range('Time depth', 77, 0, 150),
      slice: range('Latest slice', 100), thickness: range('Slice width', 100, 1),
      size: range('Point size', 2.1, .5, 7, .1, ' px'), threshold,
      background: range('Background', 40)
    }
  }
};

export const isTimeEffect = name => Object.hasOwn(timeEffects, name);

export function timeSettings(name, raw = {}) {
  const def = timeEffects[name];
  const number = (key, value, min, max) => Number.isFinite(raw[key]) ? Math.min(max, Math.max(min, raw[key])) : value;
  const result = { name };
  for (const [key, c] of Object.entries(def.controls)) {
    result[key] = c.choices ? Math.round(number(key, 0, 0, c.choices.length - 1)) : number(key, c.value, c.min, c.max);
  }
  if (def.orbit) {
    const cloud = name === '4d-photography';
    result.yaw = number('yaw', cloud ? .48 : -.18, -10000, 10000);
    result.pitch = number('pitch', cloud ? .21 : .62, -1.56, 1.56);
    result.zoom = number('zoom', cloud ? .91 : 1, .25, 6);
  }
  if (name === 'temporal-fractal') {
    result.x = number('x', .62, 0, 1);
    result.y = number('y', .5, 0, 1);
  }
  return result;
}

export function timeSize(width, height) {
  const factor = Math.min(1, 720 / Math.max(width, height));
  return { width: Math.max(2, 2 * Math.floor(width * factor / 2)), height: Math.max(2, 2 * Math.floor(height * factor / 2)) };
}

// Decode only the trailing window on seek, aligned with the playhead. A
// single frame at the start goes through the ordinary frame cache.
export function historyRange(time, duration, width, height) {
  const end = Math.max(0, Math.min(time, duration - .000001));
  const steps = Math.min(CAPACITY - 1, Math.floor(end * FPS + 1e-7));
  return { start: Math.max(0, end - steps / FPS), end, count: steps + 1, width, height, topDown: true };
}

// Slots refer to layers of the GPU texture array. Irregular playback samples
// keep their real timestamps, including when the browser drops frames.
export class TimeHistory {
  frames = [];
  push(time) {
    const last = this.frames.at(-1);
    if (last && (time < last.time - .001 || time - last.time > (CAPACITY - 1) / FPS)) this.frames = [];
    if (this.frames.length && Math.floor(time * FPS + 1e-6) === Math.floor(last.time * FPS + 1e-6)) {
      last.time = time;
      return last.slot;
    }
    const slot = this.frames.length === CAPACITY ? this.frames.shift().slot : this.frames.length;
    this.frames.push({ slot, time });
    return slot;
  }
  recent(span) {
    const now = this.frames.at(-1)?.time;
    return this.frames.filter(frame => now - frame.time <= span + 1e-6).reverse();
  }
}
