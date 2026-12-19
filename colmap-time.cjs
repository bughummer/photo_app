const { open } = require('node:fs/promises');
const { join } = require('node:path');

// Read the COLMAP sparse model directly. images.bin also stores every 2D
// feature, so skip those arrays instead of bringing the whole file into RAM.
async function reader(file, fn) {
  const handle = await open(file);
  let buffer = Buffer.alloc(512 * 1024), offset = 0, length = 0, position = 0;
  async function take(bytes) {
    if (bytes > 32 * 1024 * 1024) throw new Error('Unexpected COLMAP track length.');
    if (offset + bytes > length) {
      if (bytes > buffer.length) buffer = Buffer.alloc(bytes);
      length = (await handle.read(buffer, 0, buffer.length, position)).bytesRead;
      offset = 0;
      if (length < bytes) throw new Error('Truncated COLMAP model.');
    }
    offset += bytes;
    position += bytes;
    return buffer.subarray(offset - bytes, offset);
  }
  try {
    return await fn(take, bytes => { offset += bytes; position += bytes; });
  } finally { await handle.close(); }
}

async function timedLandmarks({model, start, fps}) {
  const times = new Map();
  let earliest = Infinity, orientation;
  await reader(join(model, 'images.bin'), async (take, skip) => {
    const cameras = Number((await take(8)).readBigUInt64LE());
    for (let i=0; i<cameras; i++) {
      // uint32 ID, 7 doubles, uint32 camera, our %08d.jpg name + NUL, uint64 count
      const image = await take(85);
      const name = image.toString('ascii',64,76);
      if (!/^\d{8}\.jpg$/.test(name) || image[76] !== 0) throw new Error('Unexpected COLMAP frame name.');
      const time = start + (parseInt(name,10)-1)/fps;
      times.set(image.readUInt32LE(),time);
      if (time < earliest) {
        earliest = time;
        orientation = [4,12,20,28].map(k => image.readDoubleLE(k));
      }
      skip(24 * Number(image.readBigUInt64LE(77)));
    }
  });
  if (!times.size) throw new Error('No registered cameras in this model.');
  const [w,a,b,c] = orientation;
  // Rotate to the earliest registered camera, then convert to Y up, -Z forward.
  const data = await reader(join(model, 'points3D.bin'), async (take, skip) => {
    const total = Number((await take(8)).readBigUInt64LE());
    const stride = Math.max(1, Math.ceil(total/500000));
    const result = new Float32Array(Math.ceil(total/stride)*8);
    let k=0;
    for (let i=0; i<total; i++) {
      const point = await take(51);
      const bytes = Number(point.readBigUInt64LE(43))*8;
      if (i%stride) { skip(bytes); continue; }
      const x=point.readDoubleLE(8), y=point.readDoubleLE(16), z=point.readDoubleLE(24);
      const r=point[32], g=point[33], blue=point[34];
      const track = await take(bytes);
      let first=Infinity, last=-Infinity;
      for (let j=0; j<bytes; j+=8) {
        const t = times.get(track.readUInt32LE(j));
        if (t === undefined) continue;
        first=Math.min(first,t);
        last=Math.max(last,t);
      }
      if (first>last || !Number.isFinite(x+y+z)) continue;
      const u=2*(b*z-c*y), v=2*(c*x-a*z), s=2*(a*y-b*x);
      result.set([x+w*u+b*s-c*v, -(y+w*v+c*u-a*s), -(z+w*s+a*v-b*u), first,
        r/255, g/255, blue/255, last], k);
      k+=8;
    }
    return result.subarray(0,k);
  });
  if (!data.length) throw new Error('No landmarks with registered observations.');
  // Fit the central 96% to avoid a few distant outliers shrinking the scene.
  const count=data.length/8, axis=new Float32Array(count), middle=[];
  let size=1e-6;
  for (let j=0; j<3; j++) {
    for (let i=0; i<count; i++) axis[i]=data[8*i+j];
    axis.sort();
    const lo=axis[Math.floor(count*.02)], hi=axis[Math.floor(count*.98)];
    middle.push((lo+hi)/2);
    size=Math.max(size,hi-lo);
  }
  for (let i=0; i<data.length; i+=8) {
    for (let j=0; j<3; j++) data[i+j]=1.6*(data[i+j]-middle[j])/size;
  }
  return Buffer.from(data.buffer,0,data.byteLength);
}

module.exports = { timedLandmarks };
