import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { server } from '../server.cjs';

test('smoky dissolution is localized, animated, adjustable and exports the working resolution', {timeout:90000}, async t => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    args: ['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-webgl']
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.text().includes('THREE.WebGLProgram')) errors.push(message.text()); });
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.click('#trySmoke');
  const preview = page.locator('#paintityCanvas');
  await preview.waitFor({state:'visible'});
  await page.click('#paintityPlay');
  await page.click('#smokyReset');

  // Compare a fixed phase against the zero-strength render, including the clear lower face.
  const changed = await preview.evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    const {width, height} = canvas;
    const pixels = () => ctx.getImageData(0,0,width,height).data;
    const input = document.getElementById('smokyAmount');
    const on = pixels();
    input.value = 0;
    input.dispatchEvent(new Event('input'));
    const off = pixels();
    input.value = 100;
    input.dispatchEvent(new Event('input'));
    let eyes = 0, trail = 0, lips = 0, corners = 0;
    for (let i=0; i<on.length; i+=4) {
      const x=(i/4 % width)/width, y=Math.floor(i/4/width)/height;
      if (Math.abs(on[i+1]-off[i+1]) < 5) continue;
      if (x>.43 && x<.59 && y>.31 && y<.39) eyes++;
      if (x>.63 && x<.85 && y>.08 && y<.27) trail++;
      if (x>.46 && x<.55 && y>.46 && y<.53) lips++;
      if (x<.1 || y>.88) corners++;
    }
    return {eyes, trail, lips, corners};
  });
  assert.ok(changed.eyes > 1000 && changed.trail > 200, JSON.stringify(changed));
  assert.equal(changed.lips, 0);
  assert.equal(changed.corners, 0);

  const signature = () => preview.evaluate(canvas => {
    const data = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    let hash=0;
    for (let i=0;i<data.length;i+=16) hash=Math.imul(hash,31)+data[i] | 0;
    return hash;
  });
  const first = await signature();
  await page.click('#smokyVariation');
  assert.notEqual(await signature(), first);
  await page.click('#smokyReset');
  assert.equal(await signature(), first);
  await preview.click();
  const moved = await signature();
  assert.notEqual(moved, first);
  await preview.press('ArrowRight');
  assert.notEqual(await signature(), moved);
  await page.click('#smokyReset');
  await page.locator('#smokyCompare').focus();
  await page.keyboard.down('Space');
  assert.notEqual(await signature(), first);
  await page.keyboard.up('Space');
  assert.equal(await signature(), first);
  await page.click('#paintityPlay');
  await page.waitForTimeout(400);
  await page.click('#paintityPlay');
  assert.notEqual(await signature(), first);
  const pending = page.waitForEvent('download');
  await page.click('#export');
  const file = await pending;
  assert.equal(file.suggestedFilename(), 'photo-flow-smoky-dissolution.png');
  const png = readFileSync(await file.path());
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1254,1254]);
  await page.click('[data-brush="liquid-displacement"]');
  assert.ok(await page.locator('#liquidControls').isVisible());
  assert.ok(await page.locator('#smokyActions').isHidden());
  assert.deepEqual(errors, []);
});
