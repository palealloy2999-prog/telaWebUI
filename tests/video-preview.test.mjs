import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPreviewBuffer,
  stripAnimation,
  fetchPreview,
  withVideoPreview,
} from '../webui/src/video-preview.mjs';
import { createQueue } from '../launcher/queue.mjs';

test('preview is a video-only transport option, separate from the record', () => {
  const payload = { prompt: 'test', refs: [] };
  assert.equal(withVideoPreview(payload, 'video', true).preview, 'vae:fps=6');
  for (const request of [
    payload,
    withVideoPreview(payload, 'image', true),
    withVideoPreview(payload, 'video', false),
  ])
    assert.ok(!Object.hasOwn(request, 'preview'));
});

const meta = {
  available: true,
  revision: 1,
  frame_width: 4,
  frame_height: 3,
  frame_count: 2,
  source: 'linear',
  fps: 0,
  step: 2,
  steps: 6,
};
const png = () => new Response('png', { headers: { 'Content-Type': 'image/png' } });
test('per-job preview buffers evict by count and bytes and revoke every URL on teardown', (t) => {
  const revoked = t.mock.method(URL, 'revokeObjectURL');
  const buffer = createPreviewBuffer();
  const add = (revision, size = 1) =>
    buffer.append({
      frame: { single: true, revision },
      blob: new Blob([new Uint8Array(size)]),
    });
  const first = add(1)[0].url;
  for (let i = 2; i <= 8; i++) add(i);
  const recent = add(9);
  assert.deepEqual(
    recent.map((item) => item.frame.revision),
    [2, 3, 4, 5, 6, 7, 8, 9],
  );
  assert.equal(revoked.mock.calls[0].arguments[0], first);
  const large = add(10, 8 * 1024 * 1024);
  assert.equal(large.length, 1);
  assert.equal(revoked.mock.callCount(), 9);
  const strip = buffer.append({ frame: meta, blob: new Blob(['strip']) });
  assert.equal(strip.length, 1);
  assert.equal(revoked.mock.calls[9].arguments[0], large[0].url);
  assert.equal(add(11).length, 1);
  buffer.clear();
  buffer.clear();
  assert.equal(revoked.mock.callCount(), 12);
  assert.equal(new Set(revoked.mock.calls.map((call) => call.arguments[0])).size, 12);
  assert.equal(add(1).length, 1);
  buffer.clear();
});

test('strip frame numbers and effective frame rate', () => {
  for (const n of [1, 2, 6]) {
    const { frames, duration } = stripAnimation(n, 6);
    assert.equal(duration, (1000 * n) / 6);
    for (let i = 0; i < n; i++) assert.equal(frames[i]['--preview-frame'], String(i + 1));
    assert.equal(frames.at(-1)['--preview-frame'], '1');
  }
  assert.equal(stripAnimation(2, 0).duration, 2000);
  const output = (n) =>
    stripAnimation(n, 6, 124).frames.map((frame) => Number(frame['--output-frame']));
  assert.deepEqual(output(1), [1, 1]);
  assert.deepEqual(output(2), [1, 124, 1]);
  assert.deepEqual(output(6), [1, 26, 50, 75, 99, 124, 1]);
  assert.equal(output(31)[15], 63);
});
test('not ready, unavailable and obsolete preview responses stay silent', async () => {
  const controller = new AbortController();
  const get = (request) => fetchPreview('a', meta, controller.signal, request);
  assert.equal(await get(() => new Response(null, { status: 409 })), undefined);
  assert.equal(await get(() => new Response(null, { status: 404 })), null);
  const pending = Promise.withResolvers();
  const old = get(() => pending.promise);
  controller.abort();
  const next = await fetchPreview('b', { ...meta, revision: 2 }, new AbortController().signal, png);
  assert.equal(next.frame.source, 'linear');
  pending.resolve(png());
  assert.equal(await old, undefined);
});
test('v0.5.26 uses the matching single PNG and converts zero-based step headers', async () => {
  const request = () =>
    new Response('png', {
      headers: {
        'Content-Type': 'image/png',
        'X-Tela-Preview-Seq': '3',
        'X-Tela-Preview-Step': '2',
        'X-Tela-Preview-Steps': '6',
      },
    });
  const get = (revision) =>
    fetchPreview(
      'a',
      { available: true, single: true, revision },
      new AbortController().signal,
      request,
    );
  assert.equal(await get(2), undefined);
  const { frame } = await get(3);
  assert.deepEqual(
    [frame.source, frame.frame_count, frame.step, frame.steps],
    [undefined, 1, 3, 6],
  );
});
test('v0.5.24 receives compatible requests', async () => {
  const submitted = Promise.withResolvers();
  const queue = createQueue({
    prepare: async () => ({ version: '0.5.24' }),
    submit: async (payload) => {
      submitted.resolve(payload);
      return { id: 'vid', status: 'completed' };
    },
    finish: async () => {},
  });
  queue.add({ localId: 'a' }, { type: 'video' }, { preview: 'vae:fps=6' });
  assert.ok(!Object.hasOwn(await submitted.promise, 'preview'));
});
test('polling publishes only changed revisions and keeps preview out of history', async () => {
  const gate = [];
  const result = { id: 'vid', status: 'in_progress', preview: meta };
  const queue = createQueue({
    prepare: async () => ({}),
    submit: async () => result,
    pause: () => new Promise((resolve) => gate.push(resolve)),
    video: async () => result,
  });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  queue.add({ localId: 'a' }, { type: 'video' }, { preview: 'vae:fps=6' });
  await tick();
  const first = queue.changes('');
  assert.deepEqual(first.records[0].livePreview, meta);
  assert.ok(!JSON.stringify(queue.list()).includes('preview'));
  gate.shift()();
  await tick();
  assert.equal(queue.changes(first.cursor).cursor, first.cursor);
  result.preview = { ...meta, revision: 2 };
  gate.shift()();
  await tick();
  const next = queue.changes(first.cursor);
  assert.equal(next.patches[0].livePreview.revision, 2);
  result.status = 'failed';
  gate.shift()();
  await tick();
  assert.ok(!queue.changes('').records[0].livePreview);
  assert.ok(!JSON.stringify(queue.list()).includes('preview'));
});
