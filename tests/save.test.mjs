import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readState, writeState, saveJob } from '../webui/src/storage.ts';
import { readMetadata } from '../shared/mp4-metadata.mjs';
import { mp4, metadataJob, readWorkflow } from './fixtures/mp4.mjs';

test('browser export writes only MP4 and respects META choice and directory permission', async () => {
  const written = new Map();
  const job = {
    localId: 'local',
    telaJobId: 'video_01234567',
    status: 'completed',
    createdAt: new Date(2026, 11, 11, 12, 34, 56).getTime(),
    prompt: 'scene',
    params: { seed: 0 },
    refs: [{ name: 'ref.png', kind: 'picture' }],
    presetName: 'int8',
    version: '0.5.19',
    savedPath: 'C:\\Users\\private-user\\exports\\previous.mp4',
  };
  const dir = {
    name: 'exports',
    queryPermission: async () => 'granted',
    requestPermission: async () => 'granted',
    getFileHandle: async (name) => ({
      createWritable: async () => ({
        write: async (value) => {
          written.set(name, value);
        },
        close: async () => {},
      }),
    }),
  };
  const result = await saveJob(job, 'data:video/mp4,example', dir, false);
  assert.equal(result, 'exports/20261211_123456_0_01234567.mp4');
  assert.equal(await written.get('20261211_123456_0_01234567.mp4').text(), 'example');
  assert.equal(written.size, 1);
  const url = URL.createObjectURL(mp4());
  try {
    await saveJob({ ...job, ...metadataJob }, url, dir, false, true);
    assert.equal((await readWorkflow(written.get('20261211_123456_42_01234567.mp4'))).version, 0.4);
    assert.equal(
      (await readMetadata(written.get('20261211_123456_42_01234567.mp4'))).prompt,
      metadataJob.prompt,
    );
    assert.equal(
      [...written.keys()].some((name) => name.endsWith('.json')),
      false,
    );
  } finally {
    URL.revokeObjectURL(url);
  }
  let prompted = false;
  await assert.rejects(
    saveJob(
      job,
      'data:video/mp4,example',
      {
        ...dir,
        queryPermission: async () => 'prompt',
        requestPermission: async () => {
          prompted = true;
          return 'granted';
        },
      },
      false,
    ),
    /許可/,
  );
  assert.equal(prompted, false);
});

test('IndexedDB closes once on success, failed read, abort and synchronous exceptions', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  let closed = 0;
  let scenario = 'success';
  const error = new Error('storage unavailable');
  const database = {
    close() {
      closed++;
    },
    transaction() {
      if (scenario === 'throw') throw error;
      const tx = {
        error,
        objectStore: () => ({
          get() {
            const request = { result: 42, error };
            queueMicrotask(() => {
              if (scenario === 'abort') tx.onabort();
              else if (scenario === 'fail') request.onerror();
              else request.onsuccess();
            });
            return request;
          },
        }),
      };
      return tx;
    },
  };
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open() {
        const open = { result: database };
        queueMicrotask(() => open.onsuccess());
        return open;
      },
    },
  });
  try {
    assert.equal(await readState('key'), 42);
    assert.equal(closed, 1);
    for (scenario of ['fail', 'abort', 'throw']) {
      const before = closed;
      await assert.rejects(readState('key'), error);
      assert.equal(closed, before + 1);
    }
    await assert.rejects(writeState('key', 42), error);
    assert.equal(closed, 5);
  } finally {
    if (original) Object.defineProperty(globalThis, 'indexedDB', original);
    else delete globalThis.indexedDB;
  }
});
