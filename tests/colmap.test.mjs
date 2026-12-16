import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';

test('COLMAP defaults to Balanced, retries GPU failures and carries the preset into dense reconstruction', async t => {
  const previous = process.env.COLMAP_GPU;
  delete process.env.COLMAP_GPU;
  t.after(() => {
    if (previous === undefined) delete process.env.COLMAP_GPU;
    else process.env.COLMAP_GPU = previous;
  });

  const commands = [];
  const option = (args, flag) => args[args.indexOf(flag) + 1];
  // Emulate the CLI outputs read by the server, including a failed GPU match.
  t.mock.method(childProcess, 'spawn', (_, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    queueMicrotask(() => {
      if (args[1] === '-h') {
        child.stdout.emit('data', 'with CUDA --FeatureExtraction.use_gpu --FeatureMatching.use_gpu');
      } else {
        commands.push(args);
        if (args.includes('-vf')) {
          for (let i = 1; i <= 3; i++) writeFileSync(join(dirname(args.at(-1)), i + '.jpg'), '');
        }
        if (args[0] === 'sequential_matcher' && option(args, '--FeatureMatching.use_gpu') === '1') {
          child.emit('close', 1);
          return;
        }
        if (args[0] === 'mapper') {
          const model = join(option(args, '--output_path'), '0');
          mkdirSync(model);
          const header = Buffer.alloc(8);
          header.writeBigUInt64LE(3n);
          writeFileSync(join(model, 'images.bin'), header);
        }
      }
      child.emit('close', 0);
    });
    return child;
  });
  const { server } = await import('../server.cjs');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const post = path => fetch(`http://127.0.0.1:${server.address().port}/api/colmap/${path}`, {
    method: 'POST', headers: { 'X-Photo-Flow': 'colmap' }
  });
  const sparse = await post('sparse?start=0&end=1');
  const steps = (await sparse.text()).trim().split('\n').map(line => JSON.parse(line));
  assert.ok(steps.at(-1).id, steps.at(-1).message);
  assert.match(steps.at(-1).message, /Balanced · CPU matching/);
  assert.match(option(commands[0], '-vf'), /fps=3,.*960/);
  const passes = commands.filter(args => args[0] === 'feature_extractor');
  assert.deepEqual(passes.map(args => option(args, '--FeatureExtraction.use_gpu')), ['1', '0']);
  assert.equal(option(passes[1], '--SiftExtraction.max_num_features'), '4096');
  assert.notEqual(option(passes[0], '--database_path'), option(passes[1], '--database_path'));
  assert.equal((await post('sparse?start=0&end=1&preset=invalid')).status, 400);
  const dense = await post('dense?id=' + steps.at(-1).id);
  assert.match(await dense.text(), /Dense point cloud ready/);
  const stereo = commands.find(args => args[0] === 'patch_match_stereo');
  assert.equal(option(stereo, '--PatchMatchStereo.max_image_size'), '960');
  assert.equal(option(stereo, '--PatchMatchStereo.num_iterations'), '3');

  process.env.COLMAP_GPU = '0';
  commands.length = 0;
  const quality = await post('sparse?start=0&end=1&preset=quality&fps=5');
  assert.match(await quality.text(), /Quality · CPU matching/);
  assert.equal(option(commands[0], '-hwaccel'), 'none');
  assert.match(option(commands[0], '-vf'), /fps=5,.*1280/);
  assert.equal(option(commands[1], '--FeatureExtraction.use_gpu'), '0');
  assert.equal(option(commands[1], '--SiftExtraction.max_num_features'), '8192');
});
