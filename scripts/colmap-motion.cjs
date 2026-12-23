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
const envDir = join(root, 'motion-0.1');
const python = join(envDir, win ? 'Scripts/python.exe' : 'bin/python');
const ready = join(envDir, 'ready');
const wheel = join(__dirname, '..', 'vendor', 'colmap-motion', 'colmap_motion-0.1.0-py3-none-any.whl');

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

// Match the bundled wheel's Requires-Python range and native binary dependencies.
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
    '--only-binary=:all:', '--force-reinstall', wheel], log, signal);
  await execute(python, [...moduleArgs, 'colmap_motion', '--help'], null, signal);
  await fs.writeFile(ready, '0.1');
}

async function runMotion(args, log, signal) {
  const override = process.env.COLMAP_MOTION_PYTHON;
  if (!override) await prepareMotion(log, signal);
  const flags = override ? [] : ['-I'];
  try {
    await execute(override || python, [...flags, '-X', 'utf8', '-u', '-m', 'colmap_motion', ...args], log, signal);
  } catch (error) {
    if (override && error.code === 'ENOENT') {
      throw new Error(`Cannot start ${override}. Correct COLMAP_MOTION_PYTHON or unset it for automatic setup.`);
    }
    throw error;
  }
}

module.exports = { runMotion };
