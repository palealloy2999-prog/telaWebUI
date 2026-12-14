import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveJob } from '../webui/src/storage.ts';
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
