// Each frame is a sheet of samples. Luminance supplies relief and frame age
// turns and offsets each sheet before perspective projection.
export class AfterimageFanRenderer {
  constructor(canvas, width, height) {
    this.canvas = canvas;
    canvas.width = width;
    canvas.height = height;
    this.context = canvas.getContext('2d', { alpha: false });
    this.image = this.context.createImageData(width, height);
    this.pixels = new Uint32Array(this.image.data.buffer);
    const scale = Math.min(1, 216 / Math.max(width, height));
    this.grid = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    this.sampler = this.grid.getContext('2d', { willReadFrequently: true });
  }

  render(current, histories = [], { spread = .7 } = {}) {
    const { width, height } = this.canvas;
    const grid = this.grid;
    this.pixels.fill(0xff100b09);
    for (let age = histories.length; age >= 0; age--) {
      const source = age ? histories[age - 1] : current;
      if (!source) continue;
      this.sampler.drawImage(source, 0, 0, grid.width, grid.height);
      const data = this.sampler.getImageData(0, 0, grid.width, grid.height).data;
      const angle = .22 + spread * age * .23;
      const cosine = Math.cos(angle), sine = Math.sin(angle);
      const fade = 1 / (1 + age * .19);
      for (let row = 0; row < grid.height; row++) {
        for (let column = 0; column < grid.width; column++) {
          const i = (row * grid.width + column) * 4;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          const light = (.21 * r + .72 * g + .07 * b) / 255;
          const u = (column + .5) / grid.width, v = (row + .5) / grid.height;
          // A fixed scatter pattern keeps paused and exported frames repeatable.
          const noise = ((Math.imul(i + age, 2654435761) >>> 8) / 16777216) - .5;
          if (noise + .5 < .08 + age * .04 - light * .08) continue;
          const relief = light * (.04 + age * .022) + noise * (.01 + light * age * .05);
          const depth = u * sine + age * .08 - relief;
          const perspective = 1 / (1 + depth * .32);
          const x = Math.floor(width * (.31 + (.68 * u * cosine - age * spread * .104 - relief * .38) * perspective));
          const y = Math.floor(height * (.6 + ((v - .5) * .68 - depth * .24 - age * spread * .042 - relief) * perspective));
          if (x < 0 || x >= width || y < 0 || y >= height) continue;
          const red = Math.min(255, (r + light * age * 6) * fade);
          const green = Math.min(255, (g + light * age * 15) * fade);
          const blue = Math.min(255, (b + light * age * 27) * fade);
          const color = (255 << 24) | (blue << 16) | (green << 8) | red;
          const size = Math.max(1, Math.round(width / grid.width * (.66 + light * .24) * perspective));
          for (let py = y; py < Math.min(height, y + size); py++) {
            const start = py * width + x;
            this.pixels.fill(color, start, start + Math.min(size, width - x));
          }
        }
      }
    }
    this.context.putImageData(this.image, 0, 0);
  }

  dispose() {
    this.grid.width = this.grid.height = 0;
  }
}
