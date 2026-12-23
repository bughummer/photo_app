const { createHash } = require('node:crypto');
const { existsSync } = require('node:fs');
const fs = require('node:fs/promises');
const { dirname, join, win32 } = require('node:path');

// Python Software Foundation's x64 distribution includes pip and venv.
// The SHA-512 is from NuGet's catalog entry for this exact release.
const version = '3.13.17';
const url = `https://api.nuget.org/v3-flatcontainer/python/${version}/python.${version}.nupkg`;
const digest = 'DmZ5KLtPGVc8bNiPZRM7LgeyQ6XHFvM1tWqma7nsb4IyglbSLDop4joCdqxcam14YhH+q1JIkK0eVmKRlsaynA==';

function windowsPythons(listing, searchPath) {
  // Both legacy py.exe and the Python install manager support -0p.
  // Use actual paths so a missing version never triggers a Store launch.
  const paths = new Set();
  for (const line of listing.split(/\r?\n/)) {
    const path = line.match(/[a-z]:\\.*?\.exe(?=\s*"?\s*$)/i)?.[0];
    if (path) paths.add(path);
  }
  for (const dir of searchPath.split(';')) {
    const folder = dir.trim().replace(/^"|"$/g, '');
    if (!win32.isAbsolute(folder)) continue;
    for (const name of ['python.exe', 'python3.exe']) paths.add(win32.join(folder, name));
  }
  return [...paths].filter(path => !/\\WindowsApps\\python3?\.exe$/i.test(path));
}

async function installWindowsPython(root, log, signal) {
  const directory = join(root, 'motion-python-' + version);
  const binary = join(directory, 'tools', 'python.exe');
  if (existsSync(binary)) return binary;
  await fs.mkdir(dirname(directory), {recursive:true});
  const temp = await fs.mkdtemp(directory + '-');
  try {
    log(`Downloading private Python ${version} for COLMAP Motion from NuGet (14 MiB)…`);
    const response = await fetch(url, {signal});
    if (!response.ok) throw new Error(`NuGet returned HTTP ${response.status}.`);
    const data = Buffer.from(await response.arrayBuffer());
    if (createHash('sha512').update(data).digest('base64') !== digest) {
      throw new Error('The Python download failed verification.');
    }
    signal?.throwIfAborted();
    log('Preparing the private Python runtime…');
    const archive = join(temp, 'python.zip'), extracted = join(temp, 'runtime');
    await fs.writeFile(archive, data);
    await require('extract-zip')(archive, {dir:extracted});
    signal?.throwIfAborted();
    await fs.access(join(extracted, 'tools', 'python.exe'));
    await fs.rename(extracted, directory);
    return binary;
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error(`COLMAP Motion could not prepare Python. ${error.message} Check access to api.nuget.org or install 64-bit Python 3.11, 3.12 or 3.13 and retry.`);
  } finally {
    await fs.rm(temp, {recursive:true, force:true});
  }
}

module.exports = { windowsPythons, installWindowsPython };
