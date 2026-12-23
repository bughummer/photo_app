import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { runMotion } from '../scripts/colmap-motion.cjs';
import { installWindowsPython, windowsPythons } from '../scripts/motion-runtime.cjs';

test('Motion discovers registered Python versions and ignores Windows Store aliases', () => {
  const listing = ' -V:3.13 *  C:\\Program Files\\Python313\\python.exe\r\n -3.11-64  D:\\Python311\\python.exe';
  const path = 'C:\\Users\\Test\\AppData\\Local\\Microsoft\\WindowsApps;"D:\\Tools";.';
  assert.deepEqual(windowsPythons(listing, path), [
    'C:\\Program Files\\Python313\\python.exe', 'D:\\Python311\\python.exe',
    'D:\\Tools\\python.exe', 'D:\\Tools\\python3.exe'
  ]);
});

test('Motion rejects a damaged Python runtime and cleans up for retry', async t => {
  const root = mkdtempSync(join(tmpdir(), 'motion install '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  t.mock.method(globalThis, 'fetch', async () => new Response('truncated'));
  await assert.rejects(installWindowsPython(root, () => {}, t.signal), /failed verification/);
  assert.deepEqual(readdirSync(root), []);
});

test('Motion includes the actual launcher error above the Microsoft Store suggestion', async t => {
  const previous = process.env.COLMAP_MOTION_PYTHON;
  process.env.COLMAP_MOTION_PYTHON = 'custom-python';
  t.after(() => {
    if (previous === undefined) delete process.env.COLMAP_MOTION_PYTHON;
    else process.env.COLMAP_MOTION_PYTHON = previous;
  });
  t.mock.method(childProcess, 'spawn', program => {
    assert.equal(program, 'custom-python');
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    queueMicrotask(() => {
      child.stderr.end('No suitable Python runtime found\r\nor open the Microsoft Store to the requested version.\r\n');
      child.stdout.end();
      child.emit('close', 103);
    });
    return child;
  });
  await assert.rejects(runMotion([], () => {}, t.signal),
    /No suitable Python runtime found\nor open the Microsoft Store/);
});
