const fs = require('node:fs/promises');
const { createReadStream, createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const { spawn } = require('node:child_process');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { resolveColmap } = require('./scripts/install-colmap.cjs');
const { trees, installedTrees, ensureTree } = require('./scripts/colmap-trees.cjs');
const { runMotion, motionOptions } = require('./scripts/colmap-motion.cjs');
const { timedLandmarks } = require('./colmap-time.cjs');

const ffmpeg = process.env.FFMPEG_BIN || 'ffmpeg';
let workspace, busy = false, active;

function run(program, args, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const env = { ...process.env, QT_QPA_PLATFORM: 'offscreen' };
    if (process.platform === 'win32' && program !== ffmpeg && dirname(program) !== '.') {
      const plugins = join(dirname(program), '..', 'plugins');
      env.QT_PLUGIN_PATH = [plugins, env.QT_PLUGIN_PATH].filter(Boolean).join(';');
    }
    const child = spawn(program, args, {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output = (output + chunk).slice(-64000); });
    const stop = () => child.kill('SIGKILL');
    signal.addEventListener('abort', stop, { once: true });
    child.once('error', error => {
      signal.removeEventListener('abort', stop);
      if (error.code === 'ENOENT') {
        const tool = program === ffmpeg ? 'FFMPEG' : 'COLMAP';
        reject(new Error(`Cannot find ${program}. Install ${tool} on PATH or set ${tool}_BIN to its executable path and restart Video Studio.`));
      } else reject(error);
    });
    child.once('close', (code, reason) => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) reject(signal.reason);
      else if (code === 0) resolve(output);
      else {
        const stage = program === ffmpeg ? 'FFmpeg frame extraction' : `${program} ${args[0]}`;
        const error = new Error(`${stage} failed (${reason || 'exit code ' + code}). ${output.trim().slice(-1100)}`.trim());
        error.exitCode = code;
        reject(error);
      }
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
  const { colmapPresets, defaultColmapPreset } = await import('./video/colmap-presets.mjs');
  const action = url.pathname.split('/').at(-1);
  if (req.method === 'GET' && action === 'trees') {
    try {
      const installed = await installedTrees();
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(installed));
    } catch (error) { res.writeHead(500).end(error.message); }
    return;
  }
  const ownsModel = workspace && workspace.id === url.searchParams.get('id');
  if (req.method === 'GET' && ownsModel && action === 'time' && workspace.model) {
    try {
      const data = await timedLandmarks(workspace);
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' }).end(data);
    } catch (error) { res.writeHead(500).end(error.message); }
    return;
  }
  if (req.method === 'GET' && ownsModel && ['sparse', 'dense', 'motion', 'mesh'].includes(action) && workspace[action]) {
    res.setHeader('Content-Type', 'application/octet-stream');
    await pipeline(createReadStream(workspace[action]), res).catch(() => {});
    return;
  }
  if (req.method !== 'POST' || !['sparse', 'dense', 'motion', 'trees'].includes(action)) { res.writeHead(404).end(); return; }
  if (busy) { res.writeHead(409).end('A COLMAP job is already running.'); return; }
  const start = Number(url.searchParams.get('start')), end = Number(url.searchParams.get('end'));
  const presetName = url.searchParams.get('preset') ?? defaultColmapPreset;
  if (action === 'motion' ? !['fast','balanced','detail'].includes(presetName) : !Object.hasOwn(colmapPresets, presetName)) { res.writeHead(400).end('Unknown COLMAP preset.'); return; }
  const preset = colmapPresets[presetName] || colmapPresets.balanced;
  let motion;
  if (action === 'motion') {
    try { motion = motionOptions(url.searchParams); }
    catch (error) { res.writeHead(400).end(error.message); return; }
  }
  const fps = Number(url.searchParams.get('fps') ?? preset.fps);
  if (action !== 'trees' && action !== 'dense' && !(Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start && fps >= 1 && fps <= 6)) {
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
  // The server can confirm a live job even while a native stage is silent.
  // Keep these events distinct from actual reconstruction progress.
  const heartbeat = action === 'trees' ? null : setInterval(() => {
    if (req.complete && !signal.aborted) step('', { heartbeat:true });
  }, 3000);
  const command = (name, ...args) => run(workspace.colmap, [name, ...args], signal);
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
  try {
    if (action === 'trees') {
      for (const key of Object.keys(trees)) await ensureTree(key, step, signal);
      step('All three vocabulary trees are ready.', { done:true });
      return;
    }
    if (action !== 'dense') {
      await cleanup();
      const path = await fs.mkdtemp(join(tmpdir(), 'photo-flow-colmap-'));
      workspace = { path, id:randomUUID(), preset };
      const video = join(path, 'source'), images = join(path, 'images');
      const models = join(path, 'models');

      let bytes = 0;
      const limit = new Transform({ transform(chunk, encoding, callback) {
        bytes += chunk.length;
        callback(bytes > 500 * 1024 * 1024 ? new Error('Video exceeds the 500 MB limit.') : null, chunk);
      } });
      await pipeline(req, limit, createWriteStream(video), { signal });
      if (action === 'motion') {
        step('Preparing COLMAP Motion…', { stage:'setup' });
        const output = join(path, 'motion');
        if (motion.tree !== 'off') {
          const treePath = await ensureTree(motion.tree, step, signal);
          motion.args.push('--vocab-tree', treePath);
          step('Using ' + motion.tree + ' vocabulary tree for loop closure.');
        }
        if (motion.needsNative && process.platform === 'win32') {
          motion.args.push('--colmap', await resolveColmap(step, signal));
        }
        await runMotion([video, output, '--start', String(start), '--end', String(end),
          '--preset', presetName, ...motion.args], step, signal);
        const report = JSON.parse(await fs.readFile(join(output,'report.json'),'utf8'));
        workspace.motion = join(output, report.dense_backend === 'off' ? 'sparse.ply' : 'dense.ply');
        await fs.access(workspace.motion);
        if (report.mesh_faces > 0) {
          workspace.mesh = join(output, 'mesh.ply');
          await fs.access(workspace.mesh);
        }
        const details = ['COLMAP Motion', report.registered + '/' + report.selected + ' views',
          report.sparse_backend.toUpperCase() + ' matching',
          report.dense_backend === 'off' ? 'sparse' : report.dense_backend.toUpperCase() + ' stereo'];
        if ([report.sparse_backend,report.dense_backend].includes('cuda')) details.push('GPU ' + report.gpus);
        if (motion.tree !== 'off') {
          details.push(motion.tree + ' loop search' + (report.loop_pairs != null ? ' (+' + report.loop_pairs + ' pairs)' : ''));
        }
        if (report.masked_frames != null) details.push(report.masked_frames + ' views masked');
        if (report.warnings?.length) details.push(...report.warnings);
        step(details.join(' · '), { id:workspace.id, mesh: Boolean(workspace.mesh) });
        return;
      }
      await Promise.all([fs.mkdir(images), fs.mkdir(models)]);
      step('Checking COLMAP…');
      workspace.colmap = await resolveColmap(step, signal);
      const extraction = await command('feature_extractor', '-h');
      const matching = await command('sequential_matcher', '-h');
      step(`Extracting frames at ${fps} fps (${preset.label})…`, { stage:'frames' });
      const scale = `scale='min(iw,${preset.size})':'min(ih,${preset.size})':force_original_aspect_ratio=decrease`;
      const autoDecode = process.env.COLMAP_GPU !== '0';
      const extract = auto => run(ffmpeg, [
        '-v', 'error', ...(auto ? ['-hwaccel', 'auto'] : []),
        '-ss', String(start), '-i', video, '-t', String(end-start), '-map', '0:V:0',
        '-vf', `fps=${fps},${scale}`, '-q:v', '3', '-threads:v', '1', join(images, '%08d.jpg')
      ], signal);
      try {
        await extract(autoDecode);
      } catch (error) {
        if (!autoDecode || signal.aborted || error.exitCode === undefined) throw error;
        step('Retrying frame extraction with software decoding…');
        // A decoder can fail after writing part of the sequence.
        await fs.rm(images, { recursive: true, force: true });
        await fs.mkdir(images);
        await extract(false);
      }
      await fs.unlink(video);
      const frames = (await fs.readdir(images)).length;
      if (frames < 3) throw new Error('Select an interval with at least three sampled frames.');
      const extractionFlag = extraction.includes('--FeatureExtraction.use_gpu') ? '--FeatureExtraction.use_gpu' : '--SiftExtraction.use_gpu';
      const matchingFlag = matching.includes('--FeatureMatching.use_gpu') ? '--FeatureMatching.use_gpu' : '--SiftMatching.use_gpu';
      // Leave GPU indices at COLMAP's default so it can use all visible CUDA devices.
      const useGpu = process.env.COLMAP_GPU === '1' || (process.env.COLMAP_GPU !== '0' && !/without CUDA/i.test(extraction));
      async function matchFrames(gpu) {
        // A failed GPU pass may leave partially written features or matches.
        const database = join(path, gpu ? 'gpu.db' : 'cpu.db');
        const device = gpu ? 'GPU' : 'CPU';
        step(`Extracting features from ${frames} frames on the ${device}…`, { stage:'feature_extractor' });
        await command('feature_extractor', '--database_path', database, '--image_path', images,
          '--ImageReader.single_camera', '1', extractionFlag, gpu ? '1' : '0',
          '--SiftExtraction.max_num_features', String(preset.features),
          '--SiftExtraction.first_octave', presetName === 'fast' ? '0' : '-1');
        step(`Matching neighboring frames on the ${device}…`, { stage:'sequential_matcher' });
        await command('sequential_matcher', '--database_path', database, matchingFlag, gpu ? '1' : '0');
        return { database, device };
      }
      let matched;
      try {
        matched = await matchFrames(useGpu);
      } catch (error) {
        if (!useGpu || signal.aborted) throw error;
        step('GPU processing failed. Retrying on the CPU…');
        matched = await matchFrames(false);
      }
      step('Estimating cameras and refining geometry…', { stage:'mapper' });
      await command('mapper', '--database_path', matched.database, '--image_path', images, '--output_path', models);
      const {model, count} = await largestModel(models);
      const output = join(path, 'sparse.ply');
      await command('model_converter', '--input_path', model, '--output_path', output, '--output_type', 'PLY');
      const registration = `COLMAP registered ${count} of ${frames} frames in the largest connected model.` +
        (count < .75 * frames ? ' Try a shorter interval or a higher sample rate for better overlap.' : '');
      Object.assign(workspace, {model, images, start, fps, sparse:output, registration});
      step(`${preset.label} · ${matched.device} matching. ${registration}`, { id:workspace.id });
    } else {
      if (!ownsModel || !workspace.sparse) throw new Error('Run COLMAP sparse reconstruction first.');
      const { size, iterations } = workspace.preset;
      const dense = join(workspace.path, 'dense');
      await fs.rm(dense, { recursive: true, force: true });
      workspace.dense = null;
      step('Preparing the sparse model for dense reconstruction…', { stage:'image_undistorter' });
      await command('image_undistorter', '--image_path', workspace.images, '--input_path', workspace.model,
        '--output_path', dense, '--max_image_size', String(size));
      step('Estimating dense depth maps on CUDA…', { stage:'patch_match_stereo' });
      await command('patch_match_stereo', '--workspace_path', dense, '--PatchMatchStereo.max_image_size', String(size),
        '--PatchMatchStereo.num_iterations', String(iterations));
      step('Fusing depth maps…', { stage:'stereo_fusion' });
      const output = join(dense, 'fused.ply');
      await command('stereo_fusion', '--workspace_path', dense, '--input_type', 'geometric', '--output_path', output);
      workspace.dense = output;
      step(`Dense point cloud ready. ${workspace.registration}`, { id:workspace.id });
    }
  } catch (error) {
    if (action !== 'dense' && action !== 'trees') await cleanup().catch(() => {});
    if (!signal.aborted) step(error.message, { error:true });
  } finally {
    clearInterval(heartbeat);
    busy = false;
    active = null;
    res.end();
  }
}

module.exports = { handleColmap, stopColmap: () => active?.abort(), cleanup };
