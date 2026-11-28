import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../', import.meta.url));
test('Time Sculpture renders distinct forms, edits its time window and exports the scene', {timeout:120000}, async () => {
  const port=44000+process.pid%10000;
  const url='http://127.0.0.1:'+port+'/video.html';
  const server=spawn(process.execPath,['server.cjs'],{cwd:root,env:{...process.env,PORT:String(port)},stdio:'ignore'});
  let browser;
  try {
    for(let attempt=0;attempt<50;attempt++){
      try {if((await fetch(url)).ok) break;} catch {}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
      args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-webgl']});
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',msg=>{if(msg.text().includes('Shader Error')) errors.push(msg.text());});
    await page.goto(url);
    await page.locator('#videoFile').setInputFiles(root+'tests/fixtures/sample.mp4');
    await page.waitForFunction(()=>document.querySelector('#videoStatus').textContent.includes('Ready'));
    await page.locator('#videoEffect').selectOption('time-sculpture');
    await page.waitForFunction(()=>document.querySelector('#videoStatus').textContent.includes('Time Sculpture frame'));
    await page.locator('#videoTimeline').fill('0.8');
    await page.waitForFunction(()=>document.querySelector('#videoStatus').textContent.includes('0.80 s'));
    const pixels=()=>page.locator('#sculptureCanvas').evaluate(canvas=>canvas.toDataURL());
    const initial=await pixels();
    const bounds=await page.locator('#sculptureCanvas').boundingBox();
    await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
    await page.mouse.down();
    await page.mouse.move(bounds.x+bounds.width/2+80,bounds.y+bounds.height/2+30);
    await page.mouse.up();
    assert.notEqual(await pixels(),initial);
    await page.locator('#sculptureCanvas').press('Home');
    assert.equal(await pixels(),initial);
    const forms=new Set();
    for(const value of ['spiral','slices','volume','cloud']){
      await page.locator('#sculpture-shape').selectOption(value);
      forms.add(await pixels());
    }
    assert.deepEqual(errors,[]);
    assert.equal(forms.size,4);
    const cloud=await pixels();
    await page.locator('#sculpture-loop').check();
    assert.equal(await page.locator('#sourceVideo').evaluate(video=>video.loop),true);
    await page.locator('#sculpture-after').fill('1.5');
    assert.notEqual(await pixels(),cloud);
    const preset=page.locator('#sculptureControls > label select');
    const referenceLooks = ['Default','Ghost Trail','Motion Ghosts','Solid Block','Time Ring',
      'Time Ring (Faded)','Motion sculpture','Frame Stack','LiDAR Scan','Data Cloud','Neon Dust',
      'Hologram','Dreamy Glow','Glass Block','Frosted panes','Studio Sculpture'];
    const renders = new Set();
    for (const look of referenceLooks) {
      await preset.selectOption(look);
      const frame = await pixels();
      assert.ok(!renders.has(frame), look + ' must render a distinct image');
      renders.add(frame);
    }
    await preset.selectOption('Frosted panes');
    assert.equal(await page.locator('#sculpture-shape').inputValue(),'slices');
    await page.locator('#sculptureControls summary').getByText('Scene',{exact:true}).click();
    const angled=await pixels();
    await page.locator('#sculpture-camera').selectOption('overhead');
    assert.notEqual(await pixels(),angled);
    await page.locator('#sculpture-transition').selectOption('in');
    await page.locator('#videoTimeline').fill('0');
    await page.waitForFunction(()=>document.querySelector('#videoStatus').textContent.includes('0.00 s'));
    const sourceFrame=await pixels();
    await page.locator('#sculpture-transition').selectOption('none');
    assert.notEqual(await pixels(),sourceFrame);
    await preset.selectOption('Hologram');
    for(const [button,ext] of [['extractFrame','png'],['exportVideo','mp4']]){
      const [download]=await Promise.all([page.waitForEvent('download',{timeout:90000}),page.locator('#'+button).click()]);
      assert.ok(download.suggestedFilename().endsWith('.'+ext));
      assert.equal(await download.failure(),null);
    }
    await page.locator('#videoEffect').selectOption('none');
    assert.equal(await page.locator('#sculptureCanvas').isVisible(),false);
    assert.deepEqual(errors,[]);
  } finally {await browser?.close();server.kill();}
});
