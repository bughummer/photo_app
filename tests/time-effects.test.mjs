import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TimeHistory, historyRange, timeSettings, timeSize, CAPACITY } from '../video/time-effects.mjs';
import { timePLY } from '../video/time-renderer.mjs';
import { timedLandmarks } from '../colmap-time.cjs';

test('time windows stay inside the clip and GPU budget, including portrait and short footage', () => {
  const {width,height} = timeSize(2160,3840);
  assert.deepEqual([width,height],[404,720]);
  assert.ok(timeSize(2000,2000).width**2*4*CAPACITY < 96*1024*1024);
  assert.equal(historyRange(0,2,width,height).count,1);
  assert.equal(historyRange(.02,.02,width,height).count,1);
  const range=historyRange(5,4,width,height);
  assert.ok(range.end<4 && range.start>0);
  assert.equal(range.count,CAPACITY);
  assert.equal(range.end-range.start,1.5);
  assert.equal(timeSettings('temporal-fractal',{span:12}).span,1.5);
  assert.equal(timeSettings('temporal-paint',{span:NaN}).span,1.1);
});

test('live history replaces duplicates, wraps without aliasing and resets on seek', () => {
  const h=new TimeHistory();
  h.push(0);
  h.push(.01);
  assert.equal(h.frames.length,1);
  for(let i=1;i<100;i++) h.push(i/24);
  assert.equal(new Set(h.frames.map(f=>f.slot)).size,CAPACITY);
  assert.equal(h.frames.length,CAPACITY);
  assert.deepEqual(h.recent(.25).map(f=>f.time),[99,98,97,96,95,94,93].map(i=>i/24));
  h.push(.5);
  assert.deepEqual(h.recent(1.5),[{slot:0,time:.5}]);
  h.push(100);
  assert.equal(h.frames.length,1);
});

test('4D binary PLY keeps world coordinates, time and color, excluding clipped points', async () => {
  const blob = timePLY(new Float32Array([0,0,0,1,1,0,0,0, 2,-1,.5,3.25,1.2,.5,0,.9]));
  const bytes=Buffer.from(await blob.arrayBuffer());
  assert.match(bytes.toString('ascii',0,bytes.length-19),/element vertex 1\n.*\n.*\n.*\nproperty float time/);
  const v=bytes.subarray(-19);
  assert.deepEqual([0,4,8,12].map(k=>v.readFloatLE(k)),[2,-1,.5,3.25]);
  assert.deepEqual([...v.subarray(16)],[255,128,0]);
  assert.throws(()=>timePLY(new Float32Array()),/No points/);
});

test('COLMAP observation intervals use frame names, registration gaps and actual track IDs', async t => {
  const model = mkdtempSync(join(tmpdir(),'photo-flow-landmarks-'));
  t.after(()=>rmSync(model,{recursive:true,force:true}));
  const count=Buffer.alloc(8);
  count.writeBigUInt64LE(3n);
  const images=[count];
  for (const [id,index] of [[30,9],[12,1],[4,3]]) {
    const item=Buffer.alloc(85+24);
    item.writeUInt32LE(id);
    item.writeDoubleLE(1,4);
    item.write(String(index).padStart(8,'0')+'.jpg',64);
    item.writeBigUInt64LE(1n,77);
    images.push(item);
  }
  writeFileSync(join(model,'images.bin'),Buffer.concat(images));
  const points=[count];
  for (const [x,first,last] of [[0,30,12],[1,4,12],[2,30,4]]) {
    const item=Buffer.alloc(67);
    item.writeDoubleLE(x,8);
    item[32]=255;
    item.writeBigUInt64LE(2n,43);
    item.writeUInt32LE(first,51);
    item.writeUInt32LE(last,59);
    points.push(item);
  }
  writeFileSync(join(model,'points3D.bin'),Buffer.concat(points));
  const bytes=await timedLandmarks({model,start:5,fps:2});
  const data=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);
  assert.equal(data.length,24);
  assert.deepEqual([data[3],data[7],data[11],data[15],data[19],data[23]],[5,9,5,6,6,9]);
  assert.equal(data[4],1);
  assert.ok(data[0]<0 && data[16]>0);
  writeFileSync(join(model,'points3D.bin'),count);
  await assert.rejects(timedLandmarks({model,start:5,fps:2}),/Truncated/);
});
