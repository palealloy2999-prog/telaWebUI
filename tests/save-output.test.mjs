import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { saveOutput } from '../launcher/save-output.mjs';
import { artifactStem } from '../shared/artifacts.mjs';
import { validateConfig } from '../launcher/core.mjs';

const job = {
  localId: 'local',
  telaJobId: 'video_01234567',
  status: 'completed',
  createdAt: new Date(2026, 11, 11, 12, 34, 56).getTime(),
  params: { seed: 0 },
  prompt: 'saved prompt',
  refs: [],
};
const download = async () =>
  new Response('mp4 bytes', { headers: { 'Content-Type': 'video/mp4' } });
async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-output-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
test('server export writes MP4 and metadata to the configured absolute directory without overwriting', async (t) => {
  const root = await temporary(t),
    directory = path.join(root, 'exports');
  const saved = await saveOutput(
    directory,
    { ...job, savedPath: path.join(root, 'previous.mp4') },
    download,
  );
  assert.ok(path.isAbsolute(saved.savedPath));
  assert.equal(await fs.readFile(saved.savedPath, 'utf8'), 'mp4 bytes');
  const metadata = JSON.parse(await fs.readFile(saved.metadataPath, 'utf8'));
  assert.equal(metadata.prompt, job.prompt);
  assert.equal(metadata.savedPath, path.basename(saved.savedPath));
  assert.ok(!JSON.stringify(metadata).includes(root));
  const second = await saveOutput(directory, job, download);
  assert.notEqual(second.savedPath, saved.savedPath);
  assert.match(second.savedPath, /_1\.mp4$/);
  assert.equal(
    JSON.parse(await fs.readFile(second.metadataPath, 'utf8')).savedPath,
    path.basename(second.savedPath),
  );
  assert.equal(await fs.readFile(saved.savedPath, 'utf8'), 'mp4 bytes');
});
test('a metadata filename collision preserves existing data and releases the unused video reservation', async (t) => {
  const root = await temporary(t);
  const existing = path.join(root, artifactStem(job) + '.json');
  await fs.writeFile(existing, 'keep');
  const saved = await saveOutput(root, job, download);
  assert.match(saved.savedPath, /_1\.mp4$/);
  assert.equal(await fs.readFile(existing, 'utf8'), 'keep');
  await assert.rejects(fs.access(path.join(root, artifactStem(job) + '.mp4')));
});
test('invalid paths and job IDs cannot redirect the save operation', async (t) => {
  const root = await temporary(t);
  await assert.rejects(saveOutput('../outside', job, download), /フルパス/);
  await assert.rejects(saveOutput(root, { ...job, telaJobId: '../file' }, download), /ジョブID/);
  await assert.rejects(saveOutput(root, { ...job, status: 'queued' }, download), /完了/);
  const config = {
    telaPath: 'tela.exe',
    webPort: 5174,
    telaPort: 8765,
    comfyModels: root,
    telaModels: 'user/data',
    readyTimeoutMs: 1000,
    defaultPreset: 'test',
    folderSources: {},
  };
  assert.throws(() => validateConfig({ ...config, saveDirectory: 'relative' }, root), /フルパス/);
  assert.equal(validateConfig({ ...config, saveDirectory: root }, root).saveDirectory, root);
});
test('failed downloads and interrupted streams leave no incomplete output files', async (t) => {
  const root = await temporary(t);
  await assert.rejects(
    saveOutput(root, job, async () => new Response('missing', { status: 404 })),
    /取得/,
  );
  const broken = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new Error('broken stream'));
        },
      }),
      { headers: { 'Content-Type': 'video/mp4' } },
    );
  await assert.rejects(saveOutput(root, job, broken), /broken stream/);
  assert.deepEqual(await fs.readdir(root), []);
});
