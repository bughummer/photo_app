import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { server } from '../server.cjs';

test('the effect picker groups all photo tools and keeps browsing separate from selection', async t => {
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
  const catalog = await page.locator('.effect-group').evaluateAll(groups => groups.map(group => ({
    title: group.querySelector('summary').id,
    count: Number(group.querySelector('.effect-count').textContent),
    effects: [...group.querySelectorAll('[data-brush]')].map(button => button.dataset.brush)
  })));
  assert.deepEqual(catalog, [
    { title:'movementGroup', count:6, effects:['smear','swirl','bulge','water','nebula','mirror'] },
    { title:'particlesGroup', count:6, effects:['particle','fragment','disperse','pointcloud','wind','glitch'] },
    { title:'paintGroup', count:4, effects:['paint','dissolve','paintity','painterly'] },
    { title:'smokeGroup', count:6, effects:['smoke','smoky-dissolution','turbulent-ink','fractured','liquid-displacement','eroded'] }
  ]);
  assert.equal(await page.locator('.brush img').evaluateAll(images => images.filter(i => i.naturalWidth).length), 22);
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
