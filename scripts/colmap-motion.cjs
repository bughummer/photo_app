const { spawn } = require('node:child_process');
const { join } = require('node:path');
const { homedir } = require('node:os');
const { createInterface } = require('node:readline');
const { existsSync } = require('node:fs');
const win = process.platform === 'win32';
const envDir = join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'Photo Flow Studio', 'motion-0.1');
const python = join(envDir, win ? 'Scripts/python.exe' : 'bin/python');
const wheel = join(__dirname, '..', 'vendor', 'colmap-motion', 'colmap_motion-0.1.0-py3-none-any.whl');

function execute(program, args, log, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {windowsHide:true, detached:!win, stdio:['ignore','pipe','pipe']});
    let last = '';
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({input:stream}).on('line', line => { if (line.trim()) { last = line; log(line); } });
    }
    const stop = () => {
      if (!child.pid) return;
      if (win) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {windowsHide:true, stdio:'ignore'}).on('error', () => child.kill());
      else { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }
    };
    signal?.addEventListener('abort', stop, {once:true});
    child.on('error', error => reject(error.code === 'ENOENT' ? new Error('Cannot start ' + program + '. Install Python 3.12 with its launcher, then retry COLMAP Motion.') : error));
    child.on('close', code => {
      signal?.removeEventListener('abort', stop);
      if (signal?.aborted) reject(signal.reason);
      else if (code) reject(new Error(last || 'COLMAP Motion exited with code ' + code));
      else if (code === 0) resolve();
      else reject(new Error('COLMAP Motion was interrupted.'));
    });
  });
}
async function install(log, signal) {
  if (!existsSync(python)) await execute(win ? 'py' : 'python3.12', [...(win ? ['-3.12'] : []), '-m','venv',envDir],log,signal);
  await execute(python,['-m','pip','install','--only-binary=:all:',wheel],log,signal);
}
async function runMotion(args, log, signal) {
  const interpreter = process.env.COLMAP_MOTION_PYTHON || python;
  if (!process.env.COLMAP_MOTION_PYTHON && !existsSync(join(envDir, 'ready'))) {
    log('Preparing private COLMAP Motion environment (requires Python 3.12)…');
    await install(log,signal);
    await require('node:fs/promises').writeFile(join(envDir,'ready'),'0.1');
  }
  await execute(interpreter,['-u','-m','colmap_motion',...args],log,signal);
}
module.exports = {runMotion};
