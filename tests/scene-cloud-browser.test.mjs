import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { server } from '../server.cjs';

// A dense wall and one faraway point that would otherwise shrink it to a speck.
function makeCloud(count) {
  const header = Buffer.from(`ply
format binary_little_endian 1.0
element vertex ${count}
property float x
property float y
property float z
property uchar red
property uchar green
property uchar blue
end_header
`);
  const data = Buffer.alloc(count * 15);
  for (let i = 0; i < count; i++) {
    const offset = 15 * i;
    data.writeFloatLE(i === 0 ? 100000 : i % 1080, offset);
    data.writeFloatLE(Math.floor(i / 1080), offset + 4);
    data.writeFloatLE(0, offset + 8);
    data[offset + 12] = 220;
    data[offset + 13] = 125;
    data[offset + 14] = 50;
  }
  return Buffer.concat([header, data]);
}

test('Scene Point Cloud draws a full dense PLY, fits around outliers and preserves the saved file', { timeout: 90000 }, async t => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: {width: 1305, height: 800} });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // Read the center scanline while the WebGL drawing buffer is still available.
  await page.addInitScript(() => {
    const draw = WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays = function(mode, first, count) {
      draw.call(this, mode, first, count);
      if (mode !== this.POINTS || this.canvas.id !== 'sceneCanvas') return;
      const width = this.drawingBufferWidth;
      const pixels = new Uint8Array(width * 4);
      this.readPixels(0, this.drawingBufferHeight >> 1, width, 1, this.RGBA, this.UNSIGNED_BYTE, pixels);
      let filled = 0;
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 200) filled++;
      window.cloudDraw = { count, coverage: filled / width };
    };
  });
  const count = 744053, buffer = makeCloud(count);
  await page.goto(`http://127.0.0.1:${server.address().port}/video.html`);
  await page.selectOption('#videoEffect', 'scene-cloud');
  await page.setInputFiles('#scenePlyFile', {name: 'walk.ply', mimeType: 'application/octet-stream', buffer});
  await page.waitForFunction(() => window.cloudDraw?.coverage > .6);
  assert.equal(await page.evaluate(() => window.cloudDraw.count), count);
  assert.ok(await page.isDisabled('#sceneDense'));
  await page.click('#sceneFitAll');
  await page.waitForFunction(() => window.cloudDraw.coverage < .05);
  await page.click('#sceneFit');
  await page.waitForFunction(() => window.cloudDraw.coverage > .6);
  await page.fill('#scenePointSize', '5');
  assert.equal(await page.innerText('#scenePointSizeValue'), '5 px');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#sceneSave')]);
  assert.ok(readFileSync(await download.path()).equals(buffer));
  await page.selectOption('#videoEffect', 'none');
  assert.ok(await page.isHidden('#sceneView'));
  assert.deepEqual(errors, []);
});
