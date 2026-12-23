const childProcess = require('node:child_process');
const { once } = require('node:events');
const { existsSync } = require('node:fs');
const fs = require('node:fs/promises');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { createInterface } = require('node:readline');
const { windowsPythons, installWindowsPython } = require('./motion-runtime.cjs');

const win = process.platform === 'win32';
const root = join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'Photo Flow Studio');
// Reuse the existing private Python environment. The ready marker tracks dependencies.
const envDir = join(root, 'motion-0.1');
const python = join(envDir, win ? 'Scripts/python.exe' : 'bin/python');
const ready = join(envDir, 'ready-0.2');
const library = join(__dirname, '..', 'vendor', 'colmap-motion');
const entry = join(library, 'run.py');

async function execute(program, args, log, signal) {
  signal?.throwIfAborted();
  const child = childProcess.spawn(program, args, {
    windowsHide: true, detached: !win, stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '', errors = '';
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', line => {
      if (!line.trim()) return;
      if (stream === child.stderr) errors = (errors + line + '\n').slice(-4096);
      else output = (output + line + '\n').slice(-4096);
      log?.(line);
    });
  }
  const stop = () => {
    if (!child.pid) return;
    if (win) {
      childProcess.spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        .on('error', () => child.kill());
    } else {
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    }
  };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const [code, reason] = await once(child, 'close');
    signal?.throwIfAborted();
    if (code !== 0) {
      const details = (errors || output).trim();
      throw new Error(`COLMAP Motion failed (${reason || 'exit code ' + code}).\n${details}`.trim());
    }
    return output || errors;
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

async function probe(program, args, signal) {
  try {
    return await execute(program, args, null, signal);
  } catch {
    signal?.throwIfAborted();
    return '';
  }
}

// Match the bundled library's Requires-Python range and native binary dependencies.
const checkPython = [
  'import sys, sysconfig',
  'if not (sys.implementation.name == "cpython" and (3, 11) <= sys.version_info < (3, 14)',
  '        and sys.maxsize > 2**32 and not sysconfig.get_config_var("Py_GIL_DISABLED")):',
  '    sys.exit(1)',
  'print(sys.version.split()[0])'
].join('\n');
const checkArgs = ['-I', '-c', checkPython];
const moduleArgs = ['-I', '-X', 'utf8', '-m'];

async function createEnvironment(log, signal) {
  const candidates = win
    ? windowsPythons(await probe('py', ['-0p'], signal), process.env.PATH || '')
    : ['python3.12', 'python3.13', 'python3.11', 'python3'];
  let failure;
  for (const candidate of candidates) {
    if (win && !existsSync(candidate)) continue;
    const version = await probe(candidate, checkArgs, signal);
    if (!version) continue;
    log(`Preparing COLMAP Motion with Python ${version.trim()}…`);
    try {
      await execute(candidate, [...moduleArgs, 'venv', envDir], log, signal);
      return;
    } catch (error) {
      signal?.throwIfAborted();
      failure = error;
    }
  }
  if (win && process.arch === 'x64') {
    const runtime = await installWindowsPython(root, log, signal);
    await execute(runtime, [...moduleArgs, 'venv', envDir], log, signal);
    return;
  }
  throw new Error('COLMAP Motion needs 64-bit Python 3.11, 3.12 or 3.13 with venv. ' + (failure?.message || 'Install a supported version and retry.'));
}

async function prepareMotion(log, signal) {
  const usable = existsSync(python) && await probe(python, checkArgs, signal);
  if (usable && existsSync(ready)) return;
  await fs.rm(ready, { force: true });
  if (!usable || !await probe(python, [...moduleArgs, 'pip', '--version'], signal)) {
    await createEnvironment(log, signal);
  }
  log('Installing COLMAP Motion and its dependencies…');
  await execute(python, [...moduleArgs, 'pip', '--require-virtualenv', 'install', '--disable-pip-version-check',
    '--only-binary=:all:', '-r', join(library, 'requirements.txt')], log, signal);
  await execute(python, ['-I', '-B', entry, '--help'], null, signal);
  await fs.writeFile(ready, '0.2');
}

// Native COLMAP writes to stage logs. Read only a small tail while a stage is active.
const nativeStages = new Set(['feature_extractor', 'sequential_matcher', 'mapper',
  'image_undistorter', 'patch_match_stereo', 'stereo_fusion', 'delaunay_mesher']);

function motionReporter(directory, log) {
  let stage, previous, reading = false;
  const poll = async () => {
    if (!stage || reading) return;
    const active = stage;
    reading = true;
    let file;
    try {
      file = await fs.open(join(directory, active + '.log'));
      const { size } = await file.stat();
      const buffer = Buffer.alloc(Math.min(size, 4096));
      await file.read(buffer, 0, buffer.length, size - buffer.length);
      const line = buffer.toString().trim().split(/[\r\n]+/).at(-1)
        .replace(/^.*?\.cc:\d+\]\s*/, '').trim();
      if (stage !== active || !line || line === previous || !/[a-z]/i.test(line)) return;
      previous = line;
      const counts = line.match(/Processed (?:file|image) \[(\d+)\/(\d+)\]/i);
      log(line.slice(0, 240), counts ? { current:Number(counts[1]), total:Number(counts[2]) } : {});
    } catch {
      // A log might not exist yet or the job might already have been removed.
    } finally {
      if (file) await file.close().catch(() => {});
      reading = false;
    }
  };
  const timer = setInterval(poll, 3000);
  function receive(line) {
    if (!line.startsWith('@motion ')) return log(line);
    let event;
    try { event = JSON.parse(line.slice(8)); }
    catch { return log(line); }
    if (typeof event?.message !== 'string') return log(line);
    if (event.stage) {
      stage = nativeStages.has(event.stage) ? event.stage : null;
      previous = null;
    }
    const { stage: name, current, total } = event;
    log(event.message, { stage:name, current, total });
  }
  return { receive, close() { stage = null; clearInterval(timer); } };
}

async function runMotion(args, log, signal) {
  const override = process.env.COLMAP_MOTION_PYTHON;
  if (!override) await prepareMotion(log, signal);
  const reporter = motionReporter(args[1], log);
  try {
    await execute(override || python, ['-I', '-B', '-X', 'utf8', '-u', entry, ...args], reporter.receive, signal);
  } catch (error) {
    if (override && error.code === 'ENOENT') {
      throw new Error(`Cannot start ${override}. Correct COLMAP_MOTION_PYTHON or unset it for automatic setup.`);
    }
    throw error;
  } finally {
    reporter.close();
  }
}

function motionOptions(params) {
  const choice = (name, values) => {
    const value = params.get(name) ?? values[0];
    if (!values.includes(value)) throw new Error('Invalid Motion setting for ' + name + '.');
    return value;
  };
  const tree = choice('tree', ['off', ...Object.keys(require('./colmap-trees.cjs').trees)]);
  const backend = choice('backend', ['auto', 'cpu', 'cuda', 'off']);
  const sparse = choice('sparse', ['auto', 'cpu', 'cuda']);
  const mesh = choice('mesh', ['none', 'poisson', 'delaunay']);
  if (mesh === 'poisson' && backend === 'off') throw new Error('Poisson requires dense reconstruction.');
  const args = ['--dense', backend, '--sparse', sparse, '--mesh', mesh,
    '--gpus', choice('gpus', ['0', '1', '0,1'])];
  for (const flag of ['mask', 'uniform']) {
    if (choice(flag, ['0','1']) === '1') args.push('--' + flag);
  }
  const ranges = {
    'sample-rate': [0.1, 60, true], 'focal-px': [1, 50000, true], threads: [1, 128],
    size: [320, 4096], features: [500, 32768], displacement: [0.005, 0.25, true],
    'stereo-views': [2, 32], iterations: [1, 12], 'loop-period': [1, 100],
    seed: [0, 2147483647], 'poisson-depth': [6, 12]
  };
  for (const [key, [min, max, decimal]] of Object.entries(ranges)) {
    if (!params.has(key)) continue;
    const value = Number(params.get(key));
    if (!params.get(key).trim() || !(value >= min && value <= max) || (!decimal && !Number.isInteger(value))) {
      throw new Error('Invalid Motion setting for ' + key + '.');
    }
    args.push('--' + key, String(value));
  }
  return { tree, args, needsNative: sparse === 'cuda' || backend === 'cuda' };
}

module.exports = { runMotion, motionOptions };
