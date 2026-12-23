import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { server } from '../server.cjs';

test('Motion downloads trees, sends overrides and keeps cloud and triangle exports separate', { timeout:90000 }, async t => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const header = 'ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\n';
  const vertices = 'end_header\n0 0 0\n1 0 0\n0 1 0\n';
  const cloud = header + vertices;
  const surface = header + 'element face 1\nproperty list uchar int vertex_indices\n' + vertices + '3 0 1 2\n';
  let cached = [], settings;
  await page.route('**/api/colmap/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const action = url.pathname.split('/').pop();
    assert.equal(request.headers()['x-photo-flow'], 'colmap');
    if (request.method() === 'GET') {
      if (action === 'trees') return route.fulfill({json:cached});
      assert.equal(url.searchParams.get('id'), 'run');
      return route.fulfill({body:action === 'mesh' ? surface : cloud});
    }
    if (action === 'trees') {
      cached = ['32K','256K','1M'];
      return route.fulfill({body:'{"done":true,"message":"Downloaded"}\n'});
    }
    settings = url.searchParams;
    return route.fulfill({body:'{"id":"run","mesh":true,"message":"Test scene"}\n'});
  });
  await page.clock.install();
  await page.goto('http://127.0.0.1:' + server.address().port + '/video.html');
  await page.selectOption('#videoEffect','colmap-motion');
  await page.click('#motionDownload');
  await page.waitForFunction(() => document.getElementById('motionCache').textContent.includes('1M'));
  await page.setInputFiles('#videoFile','tests/fixtures/sample.mp4');
  await page.selectOption('#motionBackend','off');
  assert.ok(await page.locator('#motionMesh option[value=poisson]').isDisabled());
  await page.selectOption('#motionBackend','cuda');
  await page.selectOption('#motionMesh','poisson');
  await page.selectOption('#motionGpus','0,1');
  await page.selectOption('#motionTree','1M');
  await page.check('#motionMask');
  await page.click('#motionAdvanced summary');
  await page.fill('[name=features]','9000');
  await page.fill('[name=displacement]','3');
  // Hold a response open so progress, idle heartbeats and cancellation can be
  // checked before the ordinary successful reconstruction below.
  await page.evaluate(() => {
    const fetch = window.fetch;
    window.fetch = (url, options) => {
      if (!String(url).includes('/api/colmap/motion?') || options.method !== 'POST') return fetch(url, options);
      const body = new ReadableStream({
        start(controller) {
          window.sendProgress = event => controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'));
          options.signal.addEventListener('abort', () => controller.error(options.signal.reason), { once:true });
          window.sendProgress({stage:'cpu_stereo', current:3, total:12, message:'3/12 views'});
        }
      });
      return Promise.resolve(new Response(body));
    };
    window.restoreFetch = () => { window.fetch = fetch; };
  });
  await page.click('#sceneBuild');
  await page.waitForSelector('#sceneMeter[aria-valuenow="25"]');
  assert.equal(await page.innerText('#sceneStep'), 'Step 6 of 8');
  assert.ok(await page.isDisabled('#sceneBuild'));
  await page.clock.fastForward(14000);
  assert.equal(await page.innerText('#sceneActivity'), 'Waiting for a response');
  await page.evaluate(() => window.sendProgress({heartbeat:true}));
  await page.waitForFunction(() => document.getElementById('sceneActivity').textContent === 'Connected');
  assert.notEqual(await page.innerText('#sceneElapsed'), '00:00');
  assert.match(await page.innerText('#sceneLastUpdate'), /Last output/);
  assert.equal(await page.innerText('#sceneDetail'), '3/12 views');
  await page.evaluate(() => window.sendProgress({stage:'poisson_meshing', message:'Building mesh'}));
  await page.waitForSelector('#sceneMeter:not([aria-valuenow])');
  assert.equal(await page.innerText('#sceneStep'), 'Step 7 of 8');
  await page.click('#sceneStop');
  await page.waitForSelector('#sceneProgress', {state:'hidden'});
  assert.ok(await page.isEnabled('#sceneBuild'));
  assert.match(await page.innerText('#videoStatus'), /stopped/i);

  await page.click('#sceneBuild');
  await page.waitForSelector('#sceneMeter[aria-valuenow="25"]');
  await page.evaluate(() => window.sendProgress({error:true, message:'Test job failed'}));
  await page.waitForSelector('#sceneProgress', {state:'hidden'});
  assert.equal(await page.innerText('#videoStatus'), 'Test job failed');
  await page.evaluate(() => window.restoreFetch());
  await page.click('#sceneBuild');
  await page.waitForSelector('#sceneToggle');
  assert.ok(await page.isHidden('#sceneProgress'));
  for (const [key, value] of Object.entries({tree:'1M', gpus:'0,1', mask:'1', features:'9000',
    backend:'cuda', mesh:'poisson', displacement:'0.03'})) assert.equal(settings.get(key), value);
  assert.ok(await page.isDisabled('#scenePointSize'));
  await page.click('#sceneToggle');
  await page.waitForFunction(() => document.getElementById('sceneToggle').textContent === 'Show mesh');
  assert.ok(await page.isEnabled('#scenePointSize'));
  for (const [button, data] of [['#sceneSaveMesh', surface], ['#sceneSave', cloud]]) {
    const [output] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
    assert.equal(readFileSync(await output.path(), 'utf8'), data);
  }
  await page.selectOption('#videoEffect','scene-cloud');
  assert.ok(await page.isHidden('#sceneSaveMesh'));
  assert.deepEqual(errors, []);
});
