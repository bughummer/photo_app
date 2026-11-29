const fs = require('node:fs/promises');
const { createReadStream, createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const { spawn } = require('node:child_process');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');

const colmap = process.env.COLMAP_BIN || 'colmap';
const ffmpeg = process.env.FFMPEG_BIN || 'ffmpeg';
let workspace, busy = false, active;

function run(program, args, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const child = spawn(program, args, { windowsHide: true, env: { ...process.env, QT_QPA_PLATFORM: 'offscreen' } });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output = (output + chunk).slice(-64000); });
    const stop = () => child.kill('SIGKILL');
    signal.addEventListener('abort', stop, { once: true });
    child.once('error', error => {
      signal.removeEventListener('abort', stop);
      reject(error.code === 'ENOENT' ? new Error(`Install ${program} and make it available to Video Studio.`) : error);
    });
    child.once('close', code => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) reject(signal.reason);
      else if (code === 0) resolve(output);
      else reject(new Error(`${program} ${args[0]} failed. ${output.trim().slice(-1100)}`));
    });
  });
}

async function largestModel(directory) {
  let model, count = 0;
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const path = join(directory, entry.name);
    const file = await fs.open(join(path, 'images.bin'));
    const header = Buffer.alloc(8);
    try { await file.read(header); } finally { await file.close(); }
    const registered = Number(header.readBigUInt64LE());
    if (registered > count) { model = path; count = registered; }
  }
  if (!model) throw new Error('COLMAP found no connected model. Try more frames per second or a section with clearer overlap.');
  return { model, count };
}

async function cleanup() {
  if (!workspace) return;
  const path = workspace.path;
  workspace = null;
  await fs.rm(path, { recursive: true, force: true });
}

async function handleColmap(req, res, url) {
  // A custom header blocks cross-origin form submissions. This API is loopback-only.
  if (req.headers['x-photo-flow'] !== 'colmap' || !/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || '')) {
    res.writeHead(403).end(); return;
  }
  const action = url.pathname.split('/').at(-1);
  const ownsModel = workspace && workspace.id === url.searchParams.get('id');
  if (req.method === 'GET' && ownsModel && ['sparse', 'dense'].includes(action) && workspace[action]) {
    res.setHeader('Content-Type', 'application/octet-stream');
    await pipeline(createReadStream(workspace[action]), res).catch(() => {});
    return;
  }
  if (req.method !== 'POST' || !['sparse', 'dense'].includes(action)) { res.writeHead(404).end(); return; }
  if (busy) { res.writeHead(409).end('A COLMAP job is already running.'); return; }
  const start = Number(url.searchParams.get('start')), end = Number(url.searchParams.get('end'));
  const fps = Number(url.searchParams.get('fps'));
  if (action === 'sparse' && !(Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start && fps >= 1 && fps <= 6)) {
    res.writeHead(400).end('Invalid interval or frame rate.'); return;
  }
  busy = true;
  const controller = new AbortController();
  active = controller;
  const signal = controller.signal;
  res.on('close', () => controller.abort());
  const step = (message, result = {}) => {
    if (!res.destroyed) res.write(JSON.stringify({ message, ...result }) + '\n');
  };
  const command = (name, ...args) => run(colmap, [name, ...args], signal);
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
  try {
    if (action === 'sparse') {
      await cleanup();
      const path = await fs.mkdtemp(join(tmpdir(), 'photo-flow-colmap-'));
      workspace = { path, id:randomUUID() };
      const video = join(path, 'source'), images = join(path, 'images');
      const database = join(path, 'database.db'), models = join(path, 'models');
      await Promise.all([fs.mkdir(images), fs.mkdir(models)]);
      let bytes = 0;
      const limit = new Transform({ transform(chunk, encoding, callback) {
        bytes += chunk.length;
        callback(bytes > 500 * 1024 * 1024 ? new Error('Video exceeds the 500 MB limit.') : null, chunk);
      } });
      await pipeline(req, limit, createWriteStream(video), { signal });
      step('Extracting frames…');
      await run(ffmpeg, ['-nostdin', '-v', 'error', '-ss', String(start), '-i', video, '-t', String(end-start),
        '-vf', `fps=${fps},scale=1280:1280:force_original_aspect_ratio=decrease`, '-q:v', '3', join(images, '%08d.jpg')], signal);
      await fs.unlink(video);
      const frames = (await fs.readdir(images)).length;
      if (frames < 3) throw new Error('Select an interval with at least three sampled frames.');
      step(`Extracting features from ${frames} frames…`);
      const gpu = process.env.COLMAP_GPU === '1' ? '1' : '0';
      const extraction = await command('feature_extractor', '-h');
      await command('feature_extractor', '--database_path', database, '--image_path', images,
        '--ImageReader.single_camera', '1', extraction.includes('--FeatureExtraction.use_gpu') ? '--FeatureExtraction.use_gpu' : '--SiftExtraction.use_gpu', gpu);
      step('Matching neighboring frames…');
      const matching = await command('sequential_matcher', '-h');
      await command('sequential_matcher', '--database_path', database,
        matching.includes('--FeatureMatching.use_gpu') ? '--FeatureMatching.use_gpu' : '--SiftMatching.use_gpu', gpu);
      step('Estimating cameras and refining geometry…');
      await command('mapper', '--database_path', database, '--image_path', images, '--output_path', models);
      const {model, count} = await largestModel(models);
      const output = join(path, 'sparse.ply');
      await command('model_converter', '--input_path', model, '--output_path', output, '--output_type', 'PLY');
      Object.assign(workspace, {model, images, sparse:output});
      step(`COLMAP registered ${count} of ${frames} frames in the largest connected model.`, { id:workspace.id });
    } else {
      if (!ownsModel || !workspace.sparse) throw new Error('Run COLMAP sparse reconstruction first.');
      const dense = join(workspace.path, 'dense');
      await fs.rm(dense, { recursive: true, force: true });
      workspace.dense = null;
      step('Preparing the sparse model for dense reconstruction…');
      await command('image_undistorter', '--image_path', workspace.images, '--input_path', workspace.model,
        '--output_path', dense, '--max_image_size', '1280');
      step('Estimating dense depth maps on CUDA…');
      await command('patch_match_stereo', '--workspace_path', dense, '--PatchMatchStereo.max_image_size', '1280');
      step('Fusing depth maps…');
      const output = join(dense, 'fused.ply');
      await command('stereo_fusion', '--workspace_path', dense, '--input_type', 'geometric', '--output_path', output);
      workspace.dense = output;
      step('Dense point cloud ready.', { id:workspace.id });
    }
  } catch (error) {
    if (action === 'sparse') await cleanup().catch(() => {});
    if (!signal.aborted) step(error.message, { error:true });
  } finally {
    busy = false;
    active = null;
    res.end();
  }
}

module.exports = { handleColmap, stopColmap: () => active?.abort(), cleanup };
