// Paths stay in working-image pixels. One pixel belongs to at most one stroke.
// RG encodes a 16-bit area number. BA is the signed offset from its centerline.
export const defaults = Object.freeze({
  width: 100, angle: 52, reach: 100, density: 100, amount: 100, motion: 55
});

const columns = 256;
const floatsPerArea = 12;
const turn = Math.PI * 2;
const phase = value => ((value % turn) + turn) % turn;

export class SmokeAreas {
  constructor(width, height) {
    this.mask = { width, height, data: new Uint8Array(width * height * 4), version: 0 };
    this.table = { width: columns * 3, height: 1, data: new Float32Array(columns * floatsPerArea), version: 0 };
    this.areas = new Map();
    this.nextId = 1;
    this.selected = null;
    this.draft = { ...defaults };
  }

  get settings() {
    return this.selected?.settings ?? this.draft;
  }

  get animating() {
    for (const area of this.areas.values()) {
      if (!area.paused && area.settings.motion && area.settings.amount) return true;
    }
    return false;
  }

  newArea() {
    this.selected = null;
    this.draft = { ...defaults };
  }

  hit(x, y) {
    const { data, width, height } = this.mask;
    if (x < 0 || y < 0 || x >= width || y >= height) return null;
    const i = (Math.floor(y) * width + Math.floor(x)) * 4;
    return this.areas.get(data[i] + 256 * data[i+1]) ?? null;
  }

  start(point, diameter) {
    const existing = this.hit(point.x, point.y);
    if (existing) {
      this.selected = existing;
      return false;
    }
    const id = this.nextId++;
    const area = {
      id, origin: point, last: point, radius: Math.max(1, diameter / 2),
      settings: { ...this.settings },
      variation: 0, paused: false, offset: 0
    };
    this.areas.set(id, area);
    this.selected = area;
    this.writeSettings();
    this.extend(point);
    return true;
  }

  // Rasterize the whole capsule between successive events, including a single tap.
  extend(point) {
    const { last, radius, id } = this.selected;
    const { width, height, data } = this.mask;
    const dx = point.x - last.x, dy = point.y - last.y;
    const length2 = dx*dx + dy*dy || 1;
    const left = Math.max(0, Math.floor(Math.min(point.x, last.x) - radius));
    const top = Math.max(0, Math.floor(Math.min(point.y, last.y) - radius));
    const right = Math.min(width, Math.ceil(Math.max(point.x, last.x) + radius));
    const bottom = Math.min(height, Math.ceil(Math.max(point.y, last.y) + radius));
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const i = (y * width + x) * 4;
        const owner = data[i] + 256 * data[i+1];
        if (owner && owner !== id) continue;
        const px = x + .5 - last.x, py = y + .5 - last.y;
        const t = Math.max(0, Math.min(1, (px*dx + py*dy) / length2));
        const u = (px - t*dx) / radius, v = (py - t*dy) / radius;
        const d2 = u*u + v*v;
        if (d2 >= 1) continue;
        if (owner) {
          const ox = data[i+2]/127.5 - 1, oy = data[i+3]/127.5 - 1;
          if (ox*ox + oy*oy <= d2) continue;
        }
        data[i] = id & 255;
        data[i+1] = id >> 8;
        data[i+2] = Math.round((1 + u)*127.5);
        data[i+3] = Math.round((1 - v)*127.5);
      }
    }
    this.selected.last = point;
    this.mask.version++;
    return {left, top, right, bottom};
  }

  remove() {
    if (!this.selected) return;
    const { id } = this.selected;
    const { data } = this.mask;
    for (let i=0; i<data.length; i+=4) {
      if (data[i] + 256 * data[i+1] === id) data.fill(0, i, i+4);
    }
    this.mask.version++;
    this.areas.delete(id);
    this.newArea();
  }

  update(key, value) {
    this.settings[key] = value;
    if (this.selected) this.writeSettings();
  }

  reset() {
    if (!this.selected) return this.newArea();
    Object.assign(this.selected, {settings:{...defaults}, variation:0, paused:false, offset:0});
    this.writeSettings();
  }

  toggleMotion(atPhase) {
    const area = this.selected;
    if (!area) return;
    // When paused, offset stores a fixed phase. On resume keep that frame continuous.
    area.offset = phase(area.offset + (area.paused ? -atPhase : atPhase));
    area.paused = !area.paused;
    this.writeSettings();
  }

  writeSettings() {
    const { id, origin, radius, variation, settings, paused, offset } = this.selected;
    const { width, height } = this.mask;
    const { table } = this;
    if (id >= columns * table.height) {
      table.height *= 2;
      const larger = new Float32Array(table.height * columns * floatsPerArea);
      larger.set(table.data);
      table.data = larger;
    }
    const angle = settings.angle * Math.PI / 180;
    table.data.set([
      origin.x / width, 1 - origin.y / height, radius / Math.min(width,height), (id * 37 + variation * 71) % 997,
      Math.sin(angle), Math.cos(angle), settings.width / 100, settings.reach / 100,
      settings.density / 100, settings.amount / 100, settings.motion / 100, paused ? -1 - offset : offset
    ], id * floatsPerArea);
    table.version++;
  }

  snapshot() {
    // Export must not pick up edits made while the encoder yields to the UI.
    return {
      mask: {...this.mask, data:this.mask.data.slice()},
      table: {...this.table, data:this.table.data.slice()}
    };
  }
}
