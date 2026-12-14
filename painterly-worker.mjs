import { references, paint, finish } from './painterly.mjs';

let levels, surface, lastKey;

self.onmessage = ({data:{photo, settings, version}}) => {
  if (photo) {
    levels = references(photo);
    surface = null;
  }
  const {medium, size, length, detail, seed} = settings;
  const key = [medium, size, length, detail, seed].join('/');
  const source = levels[0];
  let pixels;
  if (settings.amount === 0) {
    pixels = source.data.slice();
  } else {
    // Relighting or blending the paint doesn't require repainting any strokes.
    if (!surface || key !== lastKey) {
      surface = paint(levels, settings);
      lastKey = key;
    }
    pixels = finish(source, surface, settings);
  }
  self.postMessage({version, pixels}, [pixels.buffer]);
};
