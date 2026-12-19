import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { server } from '../server.cjs';

async function openStudio(t) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-webgl']
  });
  t.after(() => browser.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const page = await browser.newPage();
  await page.goto(url);
  return { page, browser, url };
}

test('the effect picker groups all photo tools and keeps browsing separate from selection', async t => {
  const { page, browser, url } = await openStudio(t);
  const catalog = await page.locator('.effect-group').evaluateAll(groups => groups.map(group => ({
    title: group.querySelector('summary').id,
    count: Number(group.querySelector('.effect-count').textContent),
    effects: [...group.querySelectorAll('[data-brush]')].map(button => button.dataset.brush)
  })));
  assert.deepEqual(catalog, [
    { title:'movementGroup', count:8, effects:['smear','swirl','bulge','water','nebula','nebula-touch','nebula-path','mirror'] },
    { title:'particlesGroup', count:6, effects:['particle','fragment','disperse','pointcloud','wind','glitch'] },
    { title:'paintGroup', count:4, effects:['paint','dissolve','paintity','painterly'] },
    { title:'smokeGroup', count:6, effects:['smoke','smoky-dissolution','turbulent-ink','fractured','liquid-displacement','eroded'] }
  ]);
  assert.equal(await page.locator('.brush img').evaluateAll(images => images.filter(i => i.naturalWidth).length), 24);
  await page.locator('#size').fill('206');
  await page.locator('#particlesGroup').press('Enter');
  assert.equal(await page.locator('.effect-group[open]').count(), 1);
  assert.equal(await page.textContent('#currentEffect'), 'Fluid smear');
  await page.locator('[data-brush="wind"]').press('Space');
  assert.equal(await page.textContent('#currentEffect'), 'Wind trails');
  await page.click('#smokeGroup');
  await page.click('#effectPicker > summary');
  assert.equal(await page.locator('.brush[aria-pressed="true"]').getAttribute('data-brush'), 'wind');
  assert.equal(await page.inputValue('#size'), '206');

  const mobile = await browser.newPage({ viewport:{width:320,height:700}, hasTouch:true, isMobile:true });
  await mobile.goto(url);
  await mobile.setInputFiles('#file','tests/fixtures/still.png');
  await mobile.waitForSelector('#stage.loaded');
  await mobile.tap('#smokeGroup');
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await mobile.tap('[data-brush="liquid-displacement"]');
  assert.ok(await mobile.locator('#liquidControls').isVisible());
  assert.ok(await mobile.locator('#effectPicker:not([open])').isVisible());
  assert.equal(await mobile.textContent('#currentEffect'), 'Liquid Displacement');
  await mobile.tap('#effectPicker > summary');
  assert.ok(await mobile.locator('[data-brush="liquid-displacement"][aria-pressed="true"]').isVisible());
});

test('Nebula touch paints on press and keeps earlier marks in place during a stroke', async t => {
  const { page } = await openStudio(t);
  await page.setInputFiles('#file', 'tests/fixtures/still.png');
  await page.waitForSelector('#stage.loaded');
  await page.click('[data-brush="nebula-touch"]');
  const canvas = page.locator('#canvas');
  const box = await canvas.boundingBox();
  const snapshot = () => canvas.evaluate(async image => {
    await new Promise(requestAnimationFrame);
    const gl = image.getContext('webgl2');
    function patch(x, y) {
      // Measure the solid center, away from the feathered brush edge.
      const pixels = new Uint8Array(4 * 4 * 4);
      gl.readPixels(image.width * x - 2, image.height * (1 - y) - 2, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    }
    return { start: patch(1 / 3, 0.25), bend: patch(1 / 3, 0.75), end: patch(2 / 3, 0.75) };
  });
  const before = await snapshot();
  await page.mouse.move(box.x + box.width / 3, box.y + box.height * 0.25);
  await page.mouse.down();
  const pressed = await snapshot();
  assert.notDeepEqual(pressed.start, before.start);
  assert.deepEqual(pressed.end, before.end);
  await page.mouse.move(box.x + box.width / 3, box.y + box.height * 0.75);
  await page.mouse.move(box.x + box.width * 2 / 3, box.y + box.height * 0.75);
  await page.mouse.up();
  const painted = await snapshot();
  assert.deepEqual(painted.start, pressed.start);
  assert.notDeepEqual(painted.bend, before.bend);
  assert.notDeepEqual(painted.end, before.end);
  assert.deepEqual(await snapshot(), painted, 'stops on release');
  await page.click('#undo');
  assert.deepEqual(await snapshot(), before, 'one undo restores the full stroke');
});

test('Nebula path follows bends, recolors live and exports only the brushed area', async t => {
  const { page } = await openStudio(t);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setInputFiles('#file', 'tests/fixtures/still.png');
  await page.waitForSelector('#stage.loaded');
  await page.click('[data-brush="nebula-path"]');
  const canvas = page.locator('#canvas');
  const box = await canvas.boundingBox();
  const move = (x, y) => page.mouse.move(box.x + box.width*x, box.y + box.height*y);
  const dab = async (x, y) => {
    await move(x, y);
    await page.mouse.down();
    await page.mouse.up();
  };
  const snapshot = () => canvas.evaluate(async image => {
    await new Promise(requestAnimationFrame);
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.canvas.width = image.width;
    ctx.canvas.height = image.height;
    ctx.drawImage(image, 0, 0);
    const at = (x, y) => [...ctx.getImageData(image.width*x - 2, image.height*y - 2, 4, 4).data];
    return {
      start: at(.32,.25), middle: at(.5,.5), end: at(.65,.75),
      offPath: at(.35,.63), png: ctx.canvas.toDataURL()
    };
  });
  const before = await snapshot();
  await page.fill('#size', '110');
  await move(.14,.25);
  await page.mouse.down();
  await move(.5,.25);
  await move(.5,.75);
  await move(.86,.75);
  await page.mouse.up();
  const curved = await snapshot();
  for (const part of ['start', 'middle', 'end']) assert.notDeepEqual(curved[part], before[part], part);
  assert.deepEqual(curved.offPath, before.offPath);
  await move(.15,.63);
  await page.mouse.down();
  await move(.32,.63);
  await move(.48,.63);
  await page.mouse.up();
  const twoPaths = await snapshot();
  assert.notDeepEqual(twoPaths.offPath, before.offPath);
  assert.deepEqual(twoPaths.start, curved.start, 'extending a second path preserves the first');
  await page.selectOption('#nebulaPalette', 'ember');
  await page.selectOption('#nebulaPalette', 'reef');
  assert.deepEqual(await snapshot(), twoPaths, 'rendering both paths from scratch gives the same result');
  await page.click('#undo');
  assert.deepEqual(await snapshot(), curved);

  await page.selectOption('#nebulaPalette', 'aurora');
  const purple = await snapshot();
  assert.notDeepEqual(purple.start, curved.start);
  await page.fill('#nebulaBody', '#e62672');
  assert.equal(await page.inputValue('#nebulaPalette'), 'custom');
  const pink = await snapshot();
  assert.notDeepEqual(pink.png, purple.png);
  await page.fill('#nebulaCurl', '23');
  await page.fill('#nebulaGlow', '85');
  const adjusted = await snapshot();
  assert.notDeepEqual(adjusted.start, pink.start);
  assert.deepEqual(adjusted.offPath, before.offPath);

  await page.click('[data-nebula="area"]');
  await dab(.32,.25);
  const masked = await snapshot();
  assert.deepEqual(masked.start, adjusted.start);
  assert.deepEqual(masked.middle, before.middle);
  assert.deepEqual(masked.end, before.end);
  await page.click('#nebulaGuides');
  assert.ok(await page.isVisible('#nebulaOverlay'));
  const download = page.waitForEvent('download');
  await page.click('#export');
  const file = readFileSync(await (await download).path(), 'base64');
  const exported = await page.evaluate(async base64 => {
    const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob());
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.canvas.width = bitmap.width;
    ctx.canvas.height = bitmap.height;
    ctx.drawImage(bitmap, 0, 0);
    return ctx.canvas.toDataURL();
  }, file);
  assert.equal(exported, masked.png, 'PNG matches the photo without guides');

  await page.click('[data-nebula="erase"]');
  await dab(.32,.25);
  assert.deepEqual((await snapshot()).start, before.start);
  await page.click('#undo');
  assert.deepEqual(await snapshot(), masked);
  await page.click('#nebulaClear');
  assert.deepEqual(await snapshot(), adjusted);
  await page.click('#undo');
  assert.deepEqual(await snapshot(), masked, 'undo restores the selection');
  await page.click('#nebulaKeep');
  assert.ok(await page.isHidden('#nebulaOverlay'));
  await page.selectOption('#nebulaPalette', 'ember');
  assert.deepEqual(await snapshot(), masked, 'changing the next palette preserves the finished layer');
  await dab(.5,.5);
  assert.notDeepEqual((await snapshot()).middle, before.middle);
  await page.click('#undo');
  assert.deepEqual(await snapshot(), masked);
  await page.click('#undo');
  assert.deepEqual(await snapshot(), before);

  await page.click('[data-nebula="area"]');
  await dab(.32,.25);
  assert.deepEqual(await snapshot(), before, 'painting the area alone leaves the image intact');
  assert.ok(await page.isVisible('#nebulaOverlay'));
  await page.click('[data-nebula="path"]');
  await move(.14,.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width*.86, box.y + box.height*.25, { steps:105 });
  await page.mouse.up();
  const selectedFirst = await snapshot();
  assert.notDeepEqual(selectedFirst.start, before.start);
  assert.deepEqual(selectedFirst.offPath, before.offPath);
  await page.click('#nebulaVary');
  assert.notDeepEqual((await snapshot()).start, selectedFirst.start);
  await page.click('#reset');
  assert.deepEqual(await snapshot(), before);
  assert.ok(await page.isDisabled('#nebulaClear'));
  assert.deepEqual(errors, []);
});

test('the Nebula path example opens with editable strokes and clears on image change', async t => {
  const { page } = await openStudio(t);
  await page.setViewportSize({width:360, height:720});
  await page.click('#tryNebula');
  await page.waitForSelector('#nebulaKeep:enabled');
  assert.equal(await page.textContent('#currentEffect'), 'Nebula path');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.click('#nebulaGuides');
  assert.ok(await page.isVisible('#nebulaOverlay'));
  await page.click('#undo');
  assert.ok(await page.isEnabled('#nebulaKeep'), 'the second trail can be undone independently');
  await page.setInputFiles('#file','tests/fixtures/still.png');
  await page.waitForFunction(() => document.getElementById('canvas').width === 160);
  assert.ok(await page.isHidden('#nebulaOverlay'));
  assert.ok(await page.isDisabled('#nebulaKeep'));
  assert.ok(await page.isDisabled('#undo'));
});
