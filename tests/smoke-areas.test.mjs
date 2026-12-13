import test from 'node:test';
import assert from 'node:assert/strict';
import { SmokeAreas, defaults } from '../smoke-areas.mjs';

test('a tap and a long drag paint only their swept footprints, with the earlier area owning crossings', () => {
  const areas = new SmokeAreas(150, 70);
  areas.start({x:70,y:35}, 22);
  areas.start({x:20,y:35}, 14);
  areas.extend({x:130,y:35});
  for (let y=0; y<70; y++) for (let x=0; x<150; x++) {
    const d1 = Math.hypot(x+.5-70, y+.5-35);
    const d2 = Math.hypot(x+.5-Math.max(20,Math.min(130,x+.5)), y+.5-35);
    assert.equal(areas.hit(x,y)?.id,d1<11 ? 1 : d2<7 ? 2 : undefined);
  }
  assert.equal(areas.start({x:70,y:35}, 45), false);
  assert.equal(areas.selected.id, 1);
  assert.equal(areas.areas.size, 2);
  areas.remove();
  assert.equal(areas.hit(70,35),null);
  assert.equal(areas.hit(22,35).id,2);
});

test('settings, timing and animation export snapshots are independent', () => {
  const areas = new SmokeAreas(150, 100);
  areas.update('angle', 20);
  areas.start({x:20,y:20}, 25);
  areas.toggleMotion(1);
  const first = areas.selected;
  areas.newArea();
  areas.start({x:130,y:30}, 15);
  assert.deepEqual(areas.selected.settings, defaults);
  areas.update('angle', -55);
  const frozen = areas.snapshot();
  areas.update('density',160);
  areas.remove();
  assert.equal(first.settings.angle, 20);
  assert.equal(first.settings.density, defaults.density);
  assert.equal(first.paused, true);
  assert.equal(frozen.table.data[24+8], 1);
  assert.equal(frozen.mask.data[(30*150+130)*4],2);
  areas.start({x:20,y:20}, 25);
  areas.toggleMotion(4);
  assert.equal(first.paused, false);
  assert.equal((4+first.offset) % (2*Math.PI), 1);
  areas.reset();
  assert.deepEqual(first.settings,defaults);
});

test('area IDs and settings survive growth past one texture row', () => {
  const areas = new SmokeAreas(900,4);
  for (let i=0; i<267; i++) {
    areas.start({x:i*3+1,y:2},2);
    areas.update('motion',i%100);
  }
  assert.equal(areas.hit(766,2).id,256);
  assert.equal(areas.hit(1,2).id,1);
  assert.ok(Math.abs(areas.table.data[256*12+10]-.55)<1e-6);
});
