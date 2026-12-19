import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { server } from '../server.cjs';
import { timeEffects } from '../video/time-effects.mjs';

test('six time effects render, edit, play, scrub and export real history with audio', {timeout:240000}, async t => {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
    args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']
  });
  t.after(()=>browser.close());
  const page=await browser.newPage({acceptDownloads:true});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{ if (/GL_INVALID|WebGL: INVALID|Shader Error/.test(msg.text())) errors.push(msg.text()); });
  await page.goto('http://127.0.0.1:'+server.address().port+'/video.html');
  const ready = async label => {
    await page.waitForFunction(text=>document.querySelector('#videoStatus').textContent.includes(text)
      || document.querySelector('#videoStatus.error'),label);
    assert.equal(await page.locator('#videoStatus.error').count(),0,await page.textContent('#videoStatus'));
  };
  const download = async id => {
    const [file]=await Promise.all([page.waitForEvent('download',{timeout:90000}),page.click('#'+id)]);
    return readFileSync(await file.path());
  };
  await page.setInputFiles('#videoFile','tests/fixtures/sample.mp4');
  await ready('Ready');
  await page.fill('#videoTimeline','1.25');
  const canvas=page.locator('#timeCanvas');
  const frame=()=>canvas.evaluate(c=>c.toDataURL());
  const renders=new Set();
  for (const [name,info] of Object.entries(timeEffects)) {
    await page.selectOption('#videoEffect',name);
    await ready(info.label+' frame at 1.25');
    assert.ok(await canvas.isVisible());
    assert.ok(await page.isHidden('#videoCanvas'));
    const start=await frame();
    assert.ok(!renders.has(start),name);
    renders.add(start);
    await page.fill('#time-span','.2');
    assert.ok(start !== await frame(),name+' responds to its time window');
    await page.click('#timeReset');
    assert.ok(start === await frame(),name+' resets without feedback');
    if (name==='temporal-long-exposure') {
      const blends=new Set([start]);
      for (const mode of ['1','2','3','4']) {
        await page.selectOption('#time-mode',mode);
        blends.add(await frame());
      }
      assert.equal(blends.size,5);
      await page.selectOption('#time-mode','0');
    }
    if (info.orbit || name==='temporal-paint' || name==='temporal-fractal') {
      const box=await canvas.boundingBox();
      await page.mouse.move(box.x+box.width*.4,box.y+box.height*.54);
      await page.mouse.down();
      await page.mouse.move(box.x+box.width*.54,box.y+box.height*.42,{steps:2});
      await page.mouse.up();
      assert.ok(start !== await frame(),name+' responds to drawing or orbit');
      if (name==='temporal-paint') {
        await page.click('#paintUndo');
        assert.ok(start === await frame(),'undo restores unpainted clip');
        await page.selectOption('#time-mode','1');
        const unpainted=await frame();
        await page.fill('#paintWidth','30');
        await canvas.click();
        assert.ok(unpainted !== await frame(),'hand-painted time mask');
        await page.click('#paintErase');
        await canvas.click();
        await page.click('#paintUndo');
        await page.click('#paintErase');
      }
    }
    if (name==='4d-photography') {
      const visible=await frame();
      const ply=await download('timeSavePLY');
      assert.ok(visible===await frame(),'PLY capture preserves the displayed scene');
      const end=ply.indexOf('end_header\n')+11;
      const header=ply.toString('ascii',0,end);
      const count=Number(/element vertex (\d+)/.exec(header)[1]);
      assert.equal(ply.length-end,19*count);
      assert.ok(count>100);
      const times=new Set();
      for(let i=end;i<ply.length;i+=19) times.add(ply.readFloatLE(i+12));
      assert.ok(times.size>=3);
      await page.click('#timeIsolate');
      await page.fill('#time-thickness','45');
    }
    const png=await download('extractFrame');
    assert.equal(png.readUInt32BE(0),0x89504e47);
    const mp4=await download('exportVideo');
    assert.equal(mp4.toString('ascii',4,8),'ftyp');
    // Decode the exported file at an exact frame boundary and compare it
    // with the preview. This catches upside-down uploads and stale masks.
    const result=await page.evaluate(async encoded=>{
      const {VideoWorkerClient}=await import('./video/worker-client.mjs');
      const worker=new VideoWorkerClient();
      const file=new File([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],'test.mp4',{type:'video/mp4'});
      const read=source=>{
        const canvas=new OffscreenCanvas(160,96);
        const ctx=canvas.getContext('2d');
        ctx.drawImage(source,0,0);
        return ctx.getImageData(0,0,160,96).data;
      };
      try {
        const {hasAudio}=await worker.request('open',{file});
        const {bitmap}=await worker.request('extract',{time:1.25});
        const saved=read(bitmap), shown=read(document.querySelector('#timeCanvas'));
        bitmap.close();
        let delta=0;
        for(let i=0;i<shown.length;i++) delta+=Math.abs(saved[i]-shown[i]);
        return {hasAudio, difference:delta/shown.length};
      } finally {worker.close();}
    },mp4.toString('base64'));
    assert.ok(result.hasAudio,name);
    assert.ok(result.difference<15,name+' MP4 differs from preview by '+result.difference);
    t.diagnostic(info.label+' · mean channel error '+result.difference.toFixed(2));
    await page.click('#playVideo');
    await page.waitForFunction(()=>document.querySelector('#sourceVideo').currentTime>1.35);
    await page.fill('#videoTimeline','1.25');
    await ready(info.label+' frame at 1.25');
    assert.equal(await canvas.evaluate(c=>c.getContext('webgl2').getError()),0);
  }
  // A registered model has a separate camera, color and time window. Test
  // the transition without requiring a local COLMAP installation in CI.
  const tracks=new Float32Array([-.12,0,0,0,1,0,0,2, .12,0,0,.25,0,1,0,1.8]);
  await page.route('**/api/colmap/sparse?*',route=>route.fulfill({
    contentType:'application/x-ndjson',body:JSON.stringify({id:'test',message:'Registered two views.'})+'\n'
  }));
  await page.route('**/api/colmap/time?*',route=>route.fulfill({body:Buffer.from(tracks.buffer)}));
  await page.click('#timeDepth summary');
  await page.click('#timeBuild');
  await page.waitForSelector('#timeSwitch');
  await ready('4D Photography frame at 1.00');
  assert.ok(await page.isHidden('#time-depth'));
  const model=await download('timeSavePLY');
  assert.match(model.toString('ascii',0,180),/element vertex 2\n/);
  await page.click('#timeSwitch');
  assert.ok(await page.isVisible('#time-depth'));
  await page.selectOption('#videoEffect','temporal-paint');
  await page.fill('#videoTimeline','0.8');
  await page.selectOption('#videoEffect','none');
  assert.ok(await canvas.isHidden());
  assert.ok(await page.isVisible('#videoCanvas'));
  await page.selectOption('#videoEffect','temporal-paint');
  await page.setInputFiles('#videoFile','tests/fixtures/moving-pedestrians.mp4');
  await ready('Temporal Paint frame at 0.00');
  assert.ok(await page.isDisabled('#paintUndo'));
  assert.deepEqual(errors,[]);
});
