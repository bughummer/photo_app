import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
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
    { title:'movementGroup', count:7, effects:['smear','swirl','bulge','water','nebula','nebula-touch','mirror'] },
    { title:'particlesGroup', count:6, effects:['particle','fragment','disperse','pointcloud','wind','glitch'] },
    { title:'paintGroup', count:4, effects:['paint','dissolve','paintity','painterly'] },
    { title:'smokeGroup', count:6, effects:['smoke','smoky-dissolution','turbulent-ink','fractured','liquid-displacement','eroded'] }
  ]);
  assert.equal(await page.locator('.brush img').evaluateAll(images => images.filter(i => i.naturalWidth).length), 23);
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
