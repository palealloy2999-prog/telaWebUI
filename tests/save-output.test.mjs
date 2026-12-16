import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { saveOutput } from '../launcher/save-output.mjs';
import { artifactStem } from '../shared/artifacts.mjs';
import { validateConfig } from '../launcher/core.mjs';
import { readMetadata } from '../shared/mp4-metadata.mjs';
import { mp4, metadataJob, readWorkflow } from './fixtures/mp4.mjs';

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
test('server export writes only MP4 without META when unchecked and does not overwrite', async (t) => {
  const root = await temporary(t),
    directory = path.join(root, 'exports');
  const saved = await saveOutput(
    directory,
    { ...job, savedPath: path.join(root, 'previous.mp4') },
    download,
  );
  assert.ok(path.isAbsolute(saved.savedPath));
  assert.equal(await fs.readFile(saved.savedPath, 'utf8'), 'mp4 bytes');
  assert.equal(saved.metadataPath, undefined);
  assert.equal((await fs.readdir(directory)).length, 1);
  const second = await saveOutput(directory, job, download);
  assert.notEqual(second.savedPath, saved.savedPath);
  assert.match(second.savedPath, /_1\.mp4$/);
  assert.equal(await fs.readFile(saved.savedPath, 'utf8'), 'mp4 bytes');
});
test('server export embeds restorable META and leaves old sidecar JSON untouched', async (t) => {
  const root = await temporary(t);
  const existing = path.join(root, artifactStem(job) + '.json');
  await fs.writeFile(existing, 'keep');
  const saved = await saveOutput(
    root,
    { ...job, ...metadataJob },
    async () => new Response(mp4(), { headers: { 'Content-Type': 'video/mp4' } }),
    true,
  );
  assert.equal(path.basename(saved.savedPath), artifactStem({ ...job, ...metadataJob }) + '.mp4');
  assert.equal(
    (await readMetadata(new Blob([await fs.readFile(saved.savedPath)]))).prompt,
    metadataJob.prompt,
  );
  assert.equal(await fs.readFile(existing, 'utf8'), 'keep');
  assert.equal((await readWorkflow(new Blob([await fs.readFile(saved.savedPath)]))).version, 0.4);
  assert.deepEqual(
    (await fs.readdir(root)).sort(),
    [path.basename(existing), path.basename(saved.savedPath)].sort(),
  );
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
  assert.throws(() => validateConfig({ ...config, saveDirectory: '../outside' }, root), /絶対パス/);
  assert.equal(
    validateConfig({ ...config, saveDirectory: 'output' }, root).saveDirectory,
    'output',
  );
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

test('relative output checks real ancestors before mkdir while explicit external output works', async (t) => {
  const root = await temporary(t),
    outside = await temporary(t);
  await fs.symlink(outside, path.join(root, 'link'), 'junction');
  await assert.rejects(saveOutput('link/new/child', job, download, false, root), /WebUI外/);
  assert.deepEqual(await fs.readdir(outside), []);
  const saved = await saveOutput('日本語 空白/new', job, download, false, root);
  assert.equal(path.dirname(saved.savedPath), path.join(root, '日本語 空白', 'new'));
  const external = await saveOutput(outside, job, download, false, root);
  assert.equal(path.dirname(external.savedPath), outside);
});

test('publish exposes only complete files and concurrent saves never replace one another', async (t) => {
  const root = await temporary(t);
  let source;
  const pending = saveOutput(
    root,
    job,
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            source = c;
            c.enqueue(new Uint8Array([1]));
          },
        }),
        { headers: { 'Content-Type': 'video/mp4' } },
      ),
  );
  for (let i = 0; i < 100 && !(await fs.readdir(root)).length; i++)
    await new Promise((r) => setTimeout(r, 10));
  const midway = await fs.readdir(root);
  source.close();
  const outputs = await Promise.all([
    pending,
    saveOutput(root, job, download),
    saveOutput(root, job, download),
  ]);
  assert.equal(midway.length, 1);
  assert.ok(midway[0].endsWith('.part'));
  assert.equal(new Set(outputs.map((o) => o.savedPath)).size, 3);
  assert.equal((await fs.readdir(root)).length, 3);
  assert.equal((await fs.stat(outputs[0].savedPath)).size, 1);
});

test(
  'Windows publishes without hard links and preserves existing exports',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const root = path.join(await temporary(t), '日本語 テスト');
    t.mock.method(fs, 'link', async () => {
      throw Object.assign(new Error('unsupported'), { code: 'ENOTSUP' });
    });
    const first = await saveOutput(root, job, download);
    const second = await saveOutput(root, job, download);
    assert.notEqual(first.savedPath, second.savedPath);
    assert.equal(await fs.readFile(first.savedPath, 'utf8'), 'mp4 bytes');
    assert.equal((await fs.readdir(root)).length, 2);
  },
);
