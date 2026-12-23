const { createHash, randomUUID } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const fs = require('node:fs/promises');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { pipeline } = require('node:stream/promises');

// COLMAP 3.11.1 introduced these FAISS trees for SIFT. Older FLANN files are incompatible.
const trees = {
  '32K':  { bytes: 9477067,   sha: '921e894b7d81f5cf223df824a02b9932660cddf00a815c93fc7c0bd690fc639e' },
  '256K': { bytes: 72412636,  sha: '96ca8ec8ea60b1f73465aaf2c401fd3b3ca75cdba2d3c50d6a2f6f760f275ddc' },
  '1M':   { bytes: 282122705, sha: '7b329b4f541c03c43ed3c8b9ffcb20d288867f995f551280da24af242878aa90' }
};
const root = () => process.env.PHOTO_FLOW_VOCAB_DIR ||
  join(process.env.LOCALAPPDATA || join(homedir(), '.local', 'share'), 'Photo Flow Studio', 'vocab');
const filename = key => 'vocab_tree_faiss_flickr100K_words' + key + '.bin';
const verified = new Map();

async function available(key, path) {
  try {
    const stat = await fs.stat(path);
    if (!stat.isFile() || stat.size !== trees[key].bytes) return false;
    const signature = [stat.ino, stat.ctimeMs, stat.mtimeMs].join('/');
    if (verified.get(path) === signature) return true;
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    if (hash.digest('hex') !== trees[key].sha) return false;
    verified.set(path, signature);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function installedTrees() {
  const installed = [];
  for (const key of Object.keys(trees)) {
    if (await available(key, join(root(), filename(key)))) installed.push(key);
  }
  return installed;
}

async function ensureTree(key, step, signal) {
  if (!Object.hasOwn(trees, key)) throw new Error('Unknown vocabulary tree.');
  signal.throwIfAborted();
  const name = filename(key), path = join(root(), name);
  if (await available(key, path)) return path;
  const { bytes, sha } = trees[key];
  await fs.mkdir(root(), { recursive: true });
  const tmp = path + '.' + randomUUID() + '.part';
  step('Downloading ' + key + ' vocabulary tree from COLMAP…');
  try {
    const url = 'https://github.com/colmap/colmap/releases/download/3.11.1/' + name;
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const hash = createHash('sha256');
    let total = 0, percent = 0;
    await pipeline(response.body, async function* (chunks) {
      for await (const chunk of chunks) {
        total += chunk.length;
        if (total > bytes) throw new Error('Unexpected file size.');
        hash.update(chunk);
        const progress = Math.floor(total * 100 / bytes);
        if (progress >= percent + 2) {
          percent = progress;
          step('Downloading ' + key + ' vocabulary tree · ' + percent + '%', {current:total, total:bytes});
        }
        yield chunk;
      }
    }, createWriteStream(tmp, { flags: 'wx' }), { signal });
    if (total !== bytes || hash.digest('hex') !== sha) throw new Error('File failed verification.');
    signal.throwIfAborted();
    await fs.rename(tmp, path);
    step(key + ' vocabulary tree verified.');
    return path;
  } catch (error) {
    signal.throwIfAborted();
    throw new Error(key + ' vocabulary tree download failed. ' + error.message + ' Retry or turn loop closure off.');
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

module.exports = { trees, installedTrees, ensureTree };
