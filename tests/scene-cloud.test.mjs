import test from 'node:test';
import assert from 'node:assert/strict';
import cv from 'jsfeat';
import { reconstructScene, StreetReconstruction } from '../video/scene-reconstruction.mjs';
import { cloudPLY } from '../video/scene-cloud.mjs';

// Parallel sideways camera motion. The foreground patch moves twice as
// far per frame as the background, so its recovered depth should be half.
function planes(stationary=false, startFrame=0, seed=19) {
  const width=240,height=160,depth=13,bytes=new Uint8Array(width*height*depth*4);
  let state=seed;
  const texture=Uint8Array.from({length:512*height},()=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return 25+(state>>>25);
  });
  for(let t=0;t<depth;t++) for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const shift=stationary ? 0 : t+startFrame;
    const near=x+2*shift>80 && x+2*shift<175 && y>30 && y<129;
    const intensity=texture[y*512+x+(near ? 2:1)*shift];
    const offset=4*((t*height+y)*width+x);
    bytes.set(near ? [intensity+80,intensity,intensity,255] : [intensity,intensity,intensity+80,255],offset);
  }
  return {width,height,depth,buffer:bytes.buffer};
}

test('two-view reconstruction measures relative depth from parallax and exports RGB points',()=>{
  const cloud=reconstructScene(cv,planes());
  const near=[],far=[];
  for(let i=0;i<cloud.positions.length;i+=3) {
    (cloud.colors[i]>cloud.colors[i+2] ? near : far).push(-cloud.positions[i+2]);
  }
  const middle=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
  assert.ok(near.length>12 && far.length>24);
  const ratio=middle(far)/middle(near);
  assert.ok(ratio>1.75 && ratio<2.25,'recovered far/near depth ratio '+ratio);
  const ply=cloudPLY(cloud);
  assert.ok(ply.includes('element vertex '+cloud.positions.length/3+'\n'));
  assert.equal(ply.split('end_header\n')[1].trim().split('\n').length,cloud.positions.length/3);
});

test('an unmoving camera produces no inferred depth',()=>{
  assert.throws(()=>reconstructScene(cv,planes(true)),/Could not recover reliable depth/);
});

test('a walk extends a shared coordinate system and starts a new section after lost tracking',()=>{
  const walk=new StreetReconstruction();
  const first=walk.add(cv,planes());
  const next=walk.add(cv,planes(false,12));
  assert.equal(first.length,1);
  assert.equal(next.length,1);
  assert.equal(first[0].section,next[0].section);
  assert.ok(next[0].positions.length>0);
  // Both blocks see the same background plane in the first camera's units.
  const farDepth=chunk=>{
    const z=[];
    for(let i=0;i<chunk.positions.length;i+=3) if(chunk.colors[i+2]>chunk.colors[i]) z.push(-chunk.positions[i+2]);
    return z.sort((a,b)=>a-b)[z.length>>1];
  };
  assert.ok(Math.abs(farDepth(next[0])/farDepth(first[0])-1)<.2);
  assert.deepEqual(walk.add(cv,planes(true,0,82)),[]);
  const other=walk.add(cv,planes(false,0,82));
  assert.ok(other.length && other[0].section>next[0].section);
});
