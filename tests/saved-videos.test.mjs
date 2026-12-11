import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { once } from 'node:events';
import { createSavedVideos, streamSavedVideo } from '../launcher/saved-videos.mjs';

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-saved-video-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'user'));
  return root;
}
test('saved video registry survives restart and a changed output folder; legacy history stays inside the configured root', async (t) => {
  const root = await temporary(t),
    user = path.join(root, 'user'),
    exports = path.join(root, 'exports');
  await fs.mkdir(exports);
  const file = path.join(exports, 'saved.mp4');
  await fs.writeFile(file, 'video bytes');
  const saved = await createSavedVideos(user);
  await saved.register('job-id', file);
  const reloaded = await createSavedVideos(user);
  assert.equal(
    await reloaded.resolve('job-id', { saveDirectory: path.join(root, 'new-exports') }),
    await fs.realpath(file),
  );
  await fs.writeFile(
    path.join(user, 'history.json'),
    JSON.stringify([
      { localId: 'legacy-job', savedPath: file },
      { localId: 'outside-job', savedPath: path.join(root, 'private.mp4') },
    ]),
  );
  await fs.writeFile(path.join(root, 'private.mp4'), 'private');
  await fs.writeFile(path.join(exports, 'private.txt'), 'private');
  assert.equal(
    await reloaded.resolve('legacy-job', { saveDirectory: exports }),
    await fs.realpath(file),
  );
  assert.equal(await reloaded.resolve('outside-job', { saveDirectory: exports }), null);
  assert.equal(await reloaded.resolve('../private.mp4', { saveDirectory: root }), null);
  await saved.register('not-video', path.join(exports, 'private.txt'));
  assert.equal(await saved.resolve('not-video', {}), null);
  await fs.unlink(file);
  assert.equal(await reloaded.resolve('job-id', {}), null);
});
test('saved video streaming supports seeking, suffix ranges, HEAD and unsatisfiable ranges', async (t) => {
  const root = await temporary(t),
    file = path.join(root, 'saved.mp4');
  await fs.writeFile(file, '0123456789');
  const server = http.createServer((req, res) => {
    void streamSavedVideo(req, res, file).catch((error) => res.destroy(error));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const full = await fetch(base);
  assert.equal(full.headers.get('content-type'), 'video/mp4');
  assert.equal(full.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await full.text(), '0123456789');
  for (const [range, expected] of [
    ['bytes=2-5', '2345'],
    ['bytes=7-', '789'],
    ['bytes=-3', '789'],
  ]) {
    const result = await fetch(base, { headers: { Range: range } });
    assert.equal(result.status, 206);
    assert.equal(await result.text(), expected);
  }
  const head = await fetch(base, { method: 'HEAD' });
  assert.equal(head.headers.get('content-length'), '10');
  assert.equal(await head.text(), '');
  for (const range of ['bytes=50-', 'bytes=5-2', 'bytes=-0', 'bytes=0-1,5-6', 'invalid']) {
    const result = await fetch(base, { headers: { Range: range } });
    assert.equal(result.status, 416);
    assert.equal(result.headers.get('content-range'), 'bytes */10');
  }
});
