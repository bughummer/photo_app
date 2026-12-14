import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

test('protection survives brush changes and PNG export without the editing tint', async t => {
  const port = 40000 + process.pid % 3000;
  const server = spawn(process.execPath, ['server.cjs'], { env: {...process.env, PORT:String(port)} });
  t.after(() => server.kill());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    args: ['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-webgl']
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => { errors.push(dialog.message()); dialog.dismiss(); });
  await page.goto('http://127.0.0.1:' + port);
  await page.setInputFiles('#file', 'tests/fixtures/still.png');
  await page.click('#protect');
  const box = await page.locator('#protection').boundingBox();
  const x = box.x + box.width/2, y = box.y + box.height/2;
  await page.mouse.click(x,y);
  await page.click('#protect');
  const center = data => page.evaluate(async encoded => {
    const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + encoded)).blob());
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    return [...ctx.getImageData(80,48,1,1).data];
  },data);
  const original = await center(readFileSync('tests/fixtures/still.png','base64'));
  for (const mode of await page.locator('[data-brush]').evaluateAll(items => items.map(item => item.dataset.brush))) {
    const effect = page.locator('[data-brush="' + mode + '"]');
    if (await effect.isHidden()) await page.locator('.effect-group').filter({has:effect}).locator('summary').click();
    await effect.click();
    assert.equal(await effect.getAttribute('aria-pressed'), 'true', mode);
    await page.mouse.move(x-40,y);
    await page.mouse.down();
    await page.mouse.move(x+40,y,{steps:4});
    await page.mouse.up();
    const download = page.waitForEvent('download', {timeout:8000});
    await page.click('#export');
    assert.deepEqual(await center(readFileSync(await (await download).path(),'base64')), original, mode);
    assert.deepEqual(errors, []);
  }
  await page.click('#protect');
  await page.click('#maskClear');
  assert.equal(await page.evaluate(() => PhotoProtection.snapshot() === null), true);
  await page.click('#maskUndo');
  assert.equal(await page.evaluate(() => PhotoProtection.snapshot() !== null), true);
});
