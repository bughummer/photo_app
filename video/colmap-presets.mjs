export const defaultColmapPreset = 'balanced';

export const colmapPresets = {
  fast:     { label: 'Fast',     fps: 2, size: 800,  features: 2048, iterations: 2 },
  balanced: { label: 'Balanced', fps: 3, size: 960,  features: 4096, iterations: 3 },
  quality:  { label: 'Quality',  fps: 4, size: 1280, features: 8192, iterations: 5 }
};
