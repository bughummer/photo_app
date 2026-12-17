import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { installWindowsColmap } from '../scripts/install-colmap.cjs';

test('COLMAP setup rejects a damaged download and reuses an existing Windows install', async t => {
  const root = mkdtempSync(join(tmpdir(), 'colmap setup '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'colmap');
  const download = t.mock.method(globalThis, 'fetch', async () => new Response('incomplete'));
  const install = () => installWindowsColmap(directory, () => {}, t.signal);
  await assert.rejects(install(), /failed verification/);
  assert.deepEqual(readdirSync(root), []);

  const binary = join(directory, 'bin', 'colmap.exe');
  mkdirSync(dirname(binary), { recursive: true });
  writeFileSync(binary, '');
  assert.equal(await install(), binary);
  assert.equal(download.mock.callCount(), 1);
});

test('COLMAP defaults to Balanced, retries GPU failures and carries the preset into dense reconstruction', async t => {
  const previous = process.env.COLMAP_GPU;
  const previousBin = process.env.COLMAP_BIN;
  process.env.COLMAP_BIN = '/test tools/colmap';
  delete process.env.COLMAP_GPU;
  t.after(() => {
    if (previousBin === undefined) delete process.env.COLMAP_BIN;
    else process.env.COLMAP_BIN = previousBin;
    if (previous === undefined) delete process.env.COLMAP_GPU;
    else process.env.COLMAP_GPU = previous;
  });

  const commands = [];
  const option = (args, flag) => args[args.indexOf(flag) + 1];
  let failSoftwareDecode = false;
  let registered = 3n;
  // Emulate a decoder failing mid-sequence and a separate GPU matching failure.
  t.mock.method(childProcess, 'spawn', (program, args) => {
    if (!args.includes('-vf')) assert.equal(program, '/test tools/colmap');
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    queueMicrotask(() => {
      if (args[1] === '-h') {
        child.stdout.emit('data', 'with CUDA --FeatureExtraction.use_gpu --FeatureMatching.use_gpu');
      } else {
        commands.push(args);
        if (args.includes('-vf')) {
          if (args.includes('-hwaccel')) {
            writeFileSync(join(dirname(args.at(-1)), '00000004.jpg'), 'partial');
            child.emit('close', 1);
            return;
          }
          if (failSoftwareDecode) {
            child.stderr.emit('data', 'Unsupported codec');
            child.emit('close', 69);
            return;
          }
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
          header.writeBigUInt64LE(registered);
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
  assert.ok(steps.some(step => step.message.includes('Retrying frame extraction')));
  assert.match(steps.at(-1).message, /Balanced · CPU matching.*registered 3 of 3 frames/);
  assert.equal(option(commands[0], '-hwaccel'), 'auto');
  assert.ok(!commands[1].includes('-hwaccel'));
  assert.equal(option(commands[0], '-vf'), option(commands[1], '-vf'));
  assert.match(option(commands[0], '-vf'), /fps=3,.*960/);
  const passes = commands.filter(args => args[0] === 'feature_extractor');
  assert.deepEqual(passes.map(args => option(args, '--FeatureExtraction.use_gpu')), ['1', '0']);
  assert.equal(option(passes[1], '--SiftExtraction.max_num_features'), '4096');
  assert.notEqual(option(passes[0], '--database_path'), option(passes[1], '--database_path'));
  assert.equal((await post('sparse?start=0&end=1&preset=invalid')).status, 400);
  const dense = await post('dense?id=' + steps.at(-1).id);
  assert.match(await dense.text(), /Dense point cloud ready.*registered 3 of 3 frames/);
  const stereo = commands.find(args => args[0] === 'patch_match_stereo');
  assert.equal(option(stereo, '--PatchMatchStereo.max_image_size'), '960');
  assert.equal(option(stereo, '--PatchMatchStereo.num_iterations'), '3');

  process.env.COLMAP_GPU = '0';
  registered = 2n;
  commands.length = 0;
  const quality = await post('sparse?start=0&end=1&preset=quality&fps=5');
  assert.match(await quality.text(), /Quality · CPU matching.*registered 2 of 3 frames.*shorter interval/);
  assert.ok(!commands[0].includes('-hwaccel'));
  assert.match(option(commands[0], '-vf'), /fps=5,.*1280/);
  assert.equal(option(commands[1], '--FeatureExtraction.use_gpu'), '0');
  assert.equal(option(commands[1], '--SiftExtraction.max_num_features'), '8192');

  failSoftwareDecode = true;
  for (const gpu of ['0', '1']) {
    process.env.COLMAP_GPU = gpu;
    commands.length = 0;
    const failed = await post('sparse?start=0&end=1');
    const result = JSON.parse((await failed.text()).trim().split('\n').at(-1));
    assert.equal(result.error, true);
    assert.match(result.message, /FFmpeg frame extraction failed \(exit code 69\).*Unsupported codec/);
    assert.equal(commands.length, gpu === '0' ? 1 : 2);
  }
});
