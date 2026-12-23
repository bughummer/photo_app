import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { motionOptions } from '../scripts/colmap-motion.cjs';
import { ensureTree, installedTrees, trees } from '../scripts/colmap-trees.cjs';

test('Motion turns only supported settings into CLI options', () => {
  for (const key of ['off', '32K', '256K', '1M']) {
    const {tree, args} = motionOptions(new URLSearchParams({
      tree:key, mask:'1', uniform:'1', backend:'auto', sparse:'cuda', gpus:'0,1',
      mesh:'poisson', size:'1780', 'sample-rate':'4.5', displacement:'0.012',
      features:'9600', 'loop-period':'3', threads:'12', 'stereo-views':'9', iterations:'5',
      'focal-px':'1024', seed:'0', 'poisson-depth':'10', colmap:'/untrusted'
    }));
    assert.equal(tree, key);
    assert.ok(args.includes('--mask') && args.includes('--uniform'));
    assert.ok(!args.includes('--colmap'));
    for (const [option,value] of Object.entries({
      dense:'auto', sparse:'cuda', gpus:'0,1', mesh:'poisson', size:'1780', 'sample-rate':'4.5',
      displacement:'0.012', features:'9600', 'loop-period':'3', threads:'12', 'stereo-views':'9',
      iterations:'5', 'focal-px':'1024', seed:'0', 'poisson-depth':'10'
    })) {
      assert.equal(args[args.indexOf('--' + option) + 1],value);
    }
  }
  for (const bad of ['tree=../other.bin','gpus=0,0','backend=off&mesh=poisson','mesh=other',
    'threads=1.1','seed=NaN','sample-rate=0','displacement=Infinity','sparse=unknown','features=999999',
    'loop-period=0','mask=yes','size=','iterations=-1']) {
    assert.throws(() => motionOptions(new URLSearchParams(bad)), /Invalid|requires/);
  }
});

test('Motion tree cache rejects corrupt, incomplete and canceled downloads', async t => {
  const root = mkdtempSync(join(tmpdir(), 'motion trees '));
  const previous = process.env.PHOTO_FLOW_VOCAB_DIR;
  process.env.PHOTO_FLOW_VOCAB_DIR = root;
  t.after(() => {
    rmSync(root, {recursive:true, force:true});
    if (previous === undefined) delete process.env.PHOTO_FLOW_VOCAB_DIR;
    else process.env.PHOTO_FLOW_VOCAB_DIR = previous;
  });
  let data = new Uint8Array(trees['32K'].bytes);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(data));
  const install = (key,signal=t.signal) => ensureTree(key, () => {}, signal);
  await assert.rejects(install('../x'), /Unknown/);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(install('32K'), /verification/);
  assert.equal(fetch.mock.calls[0].arguments[0], 'https://github.com/colmap/colmap/releases/download/3.11.1/vocab_tree_faiss_flickr100K_words32K.bin');
  data = 'incomplete';
  await assert.rejects(install('256K'), /verification/);
  await assert.rejects(install('1M',AbortSignal.abort()), {name:'AbortError'});
  assert.deepEqual(await installedTrees(), []);
  assert.deepEqual(readdirSync(root), []);
});
