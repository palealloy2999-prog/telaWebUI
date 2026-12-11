import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveJob } from '../src/storage.ts';

test('artifact save writes matching MP4 and JSON and requires directory permission', async () => {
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
  assert.equal(JSON.parse(written.get('20261211_123456_0_01234567.json')).version, '0.5.19');
  assert.equal(
    JSON.parse(written.get('20261211_123456_0_01234567.json')).savedPath,
    '20261211_123456_0_01234567.mp4',
  );
  assert.ok(!written.get('20261211_123456_0_01234567.json').includes('private-user'));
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
