const fs = require('node:fs/promises');
const { existsSync, createWriteStream } = require('node:fs');
const { createHash } = require('node:crypto');
const { delimiter, dirname, join } = require('node:path');
const { pipeline } = require('node:stream/promises');

const version = '4.2.1';
const url = `https://github.com/colmap/colmap/releases/download/${version}/colmap-x64-windows-cuda.zip`;
const sha256 = 'e9c5cbd84c2ea986d2e970a2473fc2d2e6b34a2cdcf5d3df2765c319a63af881';

async function installWindowsColmap(directory, step, signal) {
  const binary = join(directory, 'bin', 'colmap.exe');
  if (existsSync(binary)) return binary;
  await fs.mkdir(dirname(directory), { recursive: true });
  const temp = await fs.mkdtemp(directory + '-');
  const archive = join(temp, 'colmap.zip'), unpacked = join(temp, 'unpacked');
  try {
    step(`Downloading COLMAP ${version} with CUDA from GitHub…`);
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`COLMAP download failed (HTTP ${response.status}).`);
    const hash = createHash('sha256');
    let bytes = 0, reported = 0;
    await pipeline(response.body, async function* (chunks) {
      for await (const chunk of chunks) {
        hash.update(chunk);
        bytes += chunk.length;
        if (bytes - reported >= 10 * 1024 * 1024) {
          reported = bytes;
          step(`Downloading COLMAP · ${Math.floor(bytes / 1048576)} of 395 MiB`);
        }
        yield chunk;
      }
    }, createWriteStream(archive), { signal });
    if (hash.digest('hex') !== sha256) throw new Error('COLMAP download failed verification. Please retry.');
    step('Installing COLMAP…');
    await require('extract-zip')(archive, { dir: unpacked });
    signal.throwIfAborted();
    await fs.access(join(unpacked, 'bin', 'colmap.exe'));
    await fs.rename(unpacked, directory);
    return binary;
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

async function resolveColmap(step, signal) {
  if (process.env.COLMAP_BIN) return process.env.COLMAP_BIN;
  if (process.platform !== 'win32') return 'colmap';
  const directory = join(process.env.LOCALAPPDATA, 'Photo Flow Studio', 'colmap-' + version);
  const paths = [join(directory, 'bin'), ...process.env.PATH.split(delimiter)];
  for (const path of paths) {
    if (!path) continue;
    const exe = join(path, 'colmap.exe');
    if (existsSync(exe)) return exe;
    // Official portable builds put COLMAP.bat next to the bin directory.
    if (existsSync(join(path, 'COLMAP.bat')) && existsSync(join(path, 'bin', 'colmap.exe'))) {
      return join(path, 'bin', 'colmap.exe');
    }
  }
  if (process.arch !== 'x64') throw new Error('Set COLMAP_BIN to the path of colmap.exe.');
  if (process.versions.electron) {
    const { response } = await require('electron').dialog.showMessageBox({
      type: 'question', buttons: ['Install COLMAP', 'Cancel'], cancelId: 1,
      message: 'Install COLMAP for Video Studio?',
      detail: `Download COLMAP ${version} with NVIDIA CUDA from GitHub (395 MiB). It will be installed for your Windows account. Reconstruction will continue after setup.`
    });
    if (response !== 0) throw new Error('COLMAP installation canceled.');
  } else if (require.main !== module) {
    throw new Error('COLMAP is missing. Run npm run install:colmap in the Photo Flow folder, then retry.');
  }
  signal.throwIfAborted();
  return installWindowsColmap(directory, step, signal);
}

if (require.main === module) {
  resolveColmap(console.log, new AbortController().signal).then(binary => {
    require('node:child_process').execFileSync(binary, ['-h'], { windowsHide: true });
    console.log(`Video Studio can use ${binary}.`);
  }).catch(error => {
    console.error(error.code === 'ENOENT' ? 'Install COLMAP with your system package manager or set COLMAP_BIN.' : error.message);
    process.exitCode = 1;
  });
}

module.exports = { resolveColmap, installWindowsColmap };
