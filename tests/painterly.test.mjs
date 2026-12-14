import test from 'node:test';
import assert from 'node:assert/strict';
import { references, paint, finish, presets } from '../painterly.mjs';

function fixture(width=139, height=83) {
  const data = new Uint8ClampedArray(width*height*4);
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const alpha = y<3 ? 0 : y<6 ? 130 : 255;
    const warm = x<width/2;
    data.set([warm ? 219 : 19, 40+y*.4, warm ? 18 : 210, alpha],(y*width+x)*4);
  }
  return {width,height,data};
}

const settings = {medium:'oil',seed:2,...presets.oil};
test('paint covers all quadrants, follows source colors, and preserves alpha on odd dimensions', () => {
  const photo = fixture();
  const original = photo.data.slice();
  const surface = paint(references(photo),settings);
  const pixels = finish(photo,surface,settings);
  const changed = [0,0,0,0];
  for (let i=0;i<original.length;i+=4) {
    assert.equal(pixels[i+3],original[i+3]);
    if (!pixels[i+3]) continue;
    const x=i/4%photo.width, y=Math.floor(i/4/photo.width);
    const warm = x<photo.width/2;
    assert.ok(warm ? pixels[i]>pixels[i+2] : pixels[i+2]>pixels[i]);
    if (Math.abs(pixels[i]-original[i])>2) changed[Number(warm)+2*Number(y>photo.height/2)]++;
  }
  assert.ok(changed.every(count => count > 700),String(changed));
  assert.deepEqual(photo.data,original);
  assert.deepEqual(finish(photo,surface,{...settings,amount:0}),original);
  assert.notDeepEqual(finish(photo,surface,{...settings,texture:0}),pixels);
});

test('stroke placement is repeatable and changes with the medium and controls', () => {
  const photo=fixture(170,110), levels=references(photo);
  const render = options => finish(photo,paint(levels,options),options);
  const oil=render(settings);
  assert.deepEqual(render(settings),oil);
  for (const change of [{seed:12},{length:15},{size:99},{detail:28},{medium:'dry'},{medium:'gouache'}]) {
    assert.notDeepEqual(render({...settings,...change}),oil,JSON.stringify(change));
  }
});

test('a thin transparent image never picks up invisible colors during reduction', () => {
  const photo = {width:1,height:2,data:new Uint8ClampedArray([0,0,255,0,225,107,42,255])};
  const levels=references(photo);
  assert.deepEqual([...levels.at(-1).data],[225,107,42,128]);
  const result=finish(photo,paint(levels,settings),settings);
  assert.equal(result[3],0);
  assert.equal(result[7],255);
});
