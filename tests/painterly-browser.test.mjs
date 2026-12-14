import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { server } from '../server.cjs';

test('Painterly repaints the full photo, exports and can sit under editable smoke strokes', {timeout:90000}, async t => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-webgl']
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => { errors.push(dialog.message()); dialog.dismiss(); });
  await page.goto('http://127.0.0.1:'+server.address().port);
  const preview = page.locator('#paintityCanvas');
  const ready = () => page.waitForSelector('#paintSmoke:enabled');
  const hash = () => preview.evaluate(canvas => {
    const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    let sum=0;
    for (let i=0;i<pixels.length;i+=4) sum=(Math.imul(sum,31)+pixels[i])|0;
    return sum;
  });

  await page.click('#tryPaint');
  await ready();
  assert.ok(await page.locator('#animationActions').isHidden());
  assert.equal(await preview.evaluate(c => c.width),1254);
  const initial = await hash();
  await page.locator('#smokyCompare').focus();
  await page.keyboard.down('Space');
  assert.notEqual(await hash(),initial);
  await page.keyboard.up('Space');
  assert.equal(await hash(),initial);

  // Replace the image before the next version finishes rendering.
  await page.click('#paintVariation');
  await page.setInputFiles('#file','tests/fixtures/still.png');
  await page.waitForFunction(() => document.getElementById('paintityCanvas').width === 160);
  await page.click('[data-medium="oil"]');
  await ready();
  const oil = await hash();
  await page.click('#paintVariation');
  await ready();
  assert.notEqual(await hash(),oil);
  await page.click('#paintReset');
  await ready();
  assert.equal(await hash(),oil);
  await page.click('[data-medium="dry"]');
  await ready();
  assert.notEqual(await hash(),oil);
  await page.click('[data-medium="gouache"]');
  await ready();
  const gouache = await hash();
  assert.notEqual(gouache,oil);

  // Only the last slider setting can replace the image.
  await page.locator('#paintAmount').evaluate(input => {
    for (const value of [60,40,0]) {
      input.value=value;
      input.dispatchEvent(new Event('input'));
    }
  });
  await ready();
  const original = await hash();
  assert.notEqual(original,gouache);
  await page.click('#paintReset');
  await ready();
  assert.equal(await hash(),gouache);
  const pending = page.waitForEvent('download');
  await page.click('#export');
  const download = await pending;
  assert.equal(download.suggestedFilename(),'photo-flow-painterly.png');
  const png = readFileSync(await download.path());
  assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[160,96]);

  await page.click('#paintSmoke');
  assert.ok(await page.isChecked('#smokeUsePaint'));
  assert.equal(await hash(),gouache);
  await page.click('#paintityPlay');
  await preview.click();
  const combined = await hash();
  assert.notEqual(combined,gouache);
  await page.uncheck('#smokeUsePaint');
  assert.notEqual(await hash(),combined);
  await page.check('#smokeUsePaint');
  assert.equal(await hash(),combined);
  await page.click('#paintGroup');
  await page.click('[data-brush="painterly"]');
  await ready();
  assert.equal(await hash(),gouache);
  await page.click('#paintSmoke');
  assert.equal(await page.inputValue('#smokyArea'),'1');
  assert.equal(await hash(),combined);
  await page.click('#movementGroup');
  await page.click('[data-brush="swirl"]');
  assert.ok(await preview.isHidden());
  assert.ok(await page.locator('#brushControls').isVisible());
  assert.deepEqual(errors,[]);
});
