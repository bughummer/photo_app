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

  // The built-in example has two strokes. Turn off only the first one.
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
  await page.selectOption('#smokyArea','2');
  await page.click('#smokyShow');
  assert.ok(await page.locator('#smokySelection').isVisible());
  assert.equal(await signature(), first);
  await page.locator('#smokyCompare').focus();
  await page.keyboard.down('Space');
  assert.ok(await page.locator('#smokySelection').isHidden());
  assert.notEqual(await signature(), first);
  await page.keyboard.up('Space');
  assert.ok(await page.locator('#smokySelection').isVisible());
  await page.click('#smokyShow');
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
  await checkUploadedPhoto(page, preview);
  await checkFrozenGif(page, preview);
  await page.click('[data-brush="liquid-displacement"]');
  assert.ok(await page.locator('#liquidControls').isVisible());
  assert.ok(await page.locator('#smokyActions').isHidden());
  assert.deepEqual(errors, []);
});

async function checkUploadedPhoto(page, preview) {
  const pixels = await page.evaluate(() => {
    const sample = document.createElement('canvas');
    sample.width=300;
    sample.height=180;
    const ctx=sample.getContext('2d');
    ctx.fillStyle='rgb(210, 32, 15)';
    ctx.fillRect(0,0,150,180);
    ctx.fillStyle='rgb(15, 200, 52)';
    ctx.fillRect(150,0,150,180);
    return sample.toDataURL().split(',')[1];
  });
  await page.setInputFiles('#file',{name:'colors.png',mimeType:'image/png',buffer:Buffer.from(pixels,'base64')});
  await page.waitForFunction(() => document.getElementById('paintityCanvas').width===300);
  assert.equal(await page.textContent('#paintityPlay'), 'Play all');
  assert.equal(await page.locator('#smokyArea option').count(), 1);
  const read = () => preview.evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0,0,300,180).data;
    let left=0, right=0, outside=0, wrongColor=0;
    const levels=new Set();
    for (let i=0; i<data.length; i+=4) {
      const x = i/4%300+.5, y = Math.floor(i/4/300)+.5;
      const [r,g,b] = data.subarray(i,i+3);
      if (x<150 ? r===210 && g===32 && b===15 : r===15 && g===200 && b===52) continue;
      if (x<150 ? r<g || r<b : g<r || g<b) wrongColor++;
      const inFirst = Math.hypot(x-Math.min(105,Math.max(45,x)),y-90)<19;
      const inSecond = Math.hypot(x-225,y-90)<19;
      if (inFirst) { left++; levels.add(r); }
      else if (inSecond) right++;
      else outside++;
    }
    const hash = start => {
      let result = 0;
      const block = ctx.getImageData(start,0,150,180).data;
      for (const channel of block) result=(Math.imul(31,result)+channel)|0;
      return result;
    };
    return {left,right,outside,wrongColor,levels:levels.size,first:hash(0),second:hash(150)};
  });
  const plain = await read();
  assert.equal(plain.left+plain.right+plain.outside, 0, 'upload is unmodified before a stroke');
  const box=await preview.boundingBox();
  const move=x => page.mouse.move(box.x+x*box.width/300,box.y+box.height/2);
  const set=(id,value) => page.locator('#'+id).evaluate((input,v) => {
    input.value=v;
    input.dispatchEvent(new Event('input'));
  },value);
  await set('smokyBrush',20);
  await move(45);
  await page.mouse.down();
  await move(105);
  await page.mouse.up();
  await set('smokyAngle',-82);
  await set('smokyMotion',72);
  await page.click('#smokyFreeze');
  const a = await read();
  assert.ok(a.left>1500 && a.levels>20,JSON.stringify(a));
  assert.equal(a.outside+a.right+a.wrongColor,0);
  await page.click('#smokyNew');
  await move(225);
  await page.mouse.down();
  await page.mouse.up();
  await set('smokyDensity',158);
  const b = await read();
  assert.equal(b.first,a.first);
  assert.ok(b.right>450,JSON.stringify(b));
  assert.equal(b.outside+b.wrongColor,0);
  await page.click('#paintityPlay');
  await page.waitForTimeout(380);
  await page.click('#paintityPlay');
  const c=await read();
  assert.equal(c.first,a.first, 'paused area stays still');
  assert.notEqual(c.second,b.second, 'other area keeps moving');
  await move(80);
  await page.mouse.down();
  await page.mouse.up();
  assert.equal(await page.inputValue('#smokyArea'),'1');
  assert.equal(await page.inputValue('#smokyAngle'),'-82');
  assert.equal(await page.inputValue('#smokyMotion'),'72');
  await set('smokyAmount',0);
  const d=await read();
  assert.equal(d.first,plain.first);
  assert.equal(d.second,c.second);
  await page.click('#smokyDelete');
  await page.selectOption('#smokyArea','2');
  assert.equal(await page.inputValue('#smokyDensity'),'158');
  assert.equal((await read()).second,c.second);
}

async function checkFrozenGif(page, preview) {
  await page.setInputFiles('#file','tests/fixtures/still.png');
  await page.waitForFunction(() => document.getElementById('paintityCanvas').width === 160);
  const box = await preview.boundingBox();
  const dab = x => page.mouse.click(box.x+x*box.width/160, box.y+22.5*box.height/96);
  await dab(20);
  await page.click('#smokyFreeze');
  await dab(60);
  await page.click('#smokyShow');
  const pending = page.waitForEvent('download');
  await page.click('#paintityGif');
  const gif = await pending;
  const result = await page.evaluate(async encoded => {
    const data = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    const decoder = new ImageDecoder({data,type:'image/gif'});
    await decoder.tracks.ready;
    const frameCount = decoder.tracks.selectedTrack.frameCount;
    const ctx = new OffscreenCanvas(160,96).getContext('2d',{willReadFrequently:true});
    let first, moving=0, outside=0;
    for (let i=0; i<frameCount; i++) {
      const {image} = await decoder.decode({frameIndex:i});
      ctx.drawImage(image,0,0);
      image.close();
      const colors = new Uint32Array(ctx.getImageData(0,0,160,96).data.buffer);
      first ??= colors;
      for (let p=0; p<colors.length; p++) {
        if (colors[p] === first[p]) continue;
        if (Math.hypot(p%160-60, Math.floor(p/160)-22) < 11) moving++;
        else outside++;
      }
    }
    decoder.close();
    return {frameCount, moving, outside};
  }, readFileSync(await gif.path(),'base64'));
  assert.equal(result.frameCount,50);
  assert.ok(result.moving > 0);
  assert.equal(result.outside,0,'only the unpaused stroke should animate in the GIF');
}
