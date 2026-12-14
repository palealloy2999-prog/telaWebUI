import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createLauncher } from '../launcher/server.mjs';
import { metadataJob } from './fixtures/mp4.mjs';
import { readMetadata } from '../shared/mp4-metadata.mjs';
import { buildRequest } from '../webui/src/request.mjs';

async function port() {
  const server = http.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const value = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return value;
}
test('queued snapshots start lazily, reuse matching process, restart changed models/LoRA, save META and restore history', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-queue-test-'));
  const config = {
    telaPath: process.execPath,
    webPort: await port(),
    telaPort: await port(),
    comfyModels: path.join(root, 'models'),
    telaModels: 'user/data',
    defaultPreset: 'test',
    readyTimeoutMs: 5000,
    folderSources: {},
    saveDirectory: 'output',
  };
  async function model(dir, name, dtype = 'I8') {
    await fs.mkdir(path.join(config.comfyModels, dir), { recursive: true });
    const json = JSON.stringify({
      'blocks.0.attn.qkv_proj.weight': { dtype, shape: [1], data_offsets: [0, 2] },
    });
    const header = Buffer.from(json.padEnd(Math.ceil(Buffer.byteLength(json) / 8) * 8));
    const size = Buffer.alloc(8);
    size.writeBigUInt64LE(BigInt(header.length));
    await fs.writeFile(
      path.join(config.comfyModels, dir, name),
      Buffer.concat([size, header, Buffer.alloc(2)]),
    );
  }
  await model('diffusion_models', 'model.safetensors');
  await model('diffusion_models', 'second.safetensors', 'BF16');
  await model('loras', 'adapter.safetensors');
  await fs.writeFile(path.join(root, 'launcher.config.json'), JSON.stringify(config));
  const spawned = [];
  let app;
  const create = () =>
    createLauncher(root, {
      readGpuMemory: async () => null,
      spawnEngine(executable, argv, options) {
        spawned.push(argv);
        return spawn(
          executable,
          [
            fileURLToPath(new URL('./fixtures/tela-queue-engine.mjs', import.meta.url)),
            ...argv.slice(1),
          ],
          options,
        );
      },
    });
  app = await create();
  t.after(async () => {
    await app.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  async function listen() {
    app.server.listen(config.webPort, '127.0.0.1');
    await once(app.server, 'listening');
  }
  await listen();
  const base = `http://127.0.0.1:${config.webPort}`;
  async function request(route, method = 'GET', data) {
    const response = await fetch(base + route, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const value = await response.json();
    assert.equal(response.status, 200, JSON.stringify(value));
    return value;
  }
  const preset = {
    ...metadataJob.preset,
    quant: { dit: 'auto' },
    loras: [],
    videoVae: '',
    audioVae: '',
    extraFlags: [],
  };
  assert.equal(app.status().running, false);
  async function enqueue(id, p = preset, model = '', mode = 'I2VA') {
    const params = { ...metadataJob.params, model, mode, steps: 4 };
    const refs = mode === 'T2VA' ? [] : metadataJob.refs;
    return request('/launcher/jobs', 'POST', {
      record: {
        ...metadataJob,
        localId: id,
        createdAt: Date.now(),
        params,
        refs,
      },
      preset: p,
      payload: buildRequest(
        id,
        params,
        refs.map((ref) => ref.name),
        refs,
      ),
      autoSave: true,
      embedMetadata: true,
    });
  }
  await enqueue('one');
  await enqueue('two', { ...preset, defaults: { advanced: { knots: '1,0.65,0' } } }, '', 'T2VA');
  const changed = { ...preset, loras: [{ file: 'adapter.safetensors', strength: 0.4 }] };
  await enqueue('three', changed, 'second.safetensors');
  await enqueue('cancelled');
  await request('/launcher/jobs/cancelled', 'DELETE');
  // Saving a preset never changes already queued snapshots.
  await request('/launcher/presets/test', 'PUT', { ...preset, label: 'Changed after enqueue' });
  let jobs;
  for (let i = 0; i < 200; i++) {
    jobs = await request('/launcher/jobs');
    if (jobs.every((j) => ['completed', 'failed'].includes(j.status) && !j.finishing)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.deepEqual(
    jobs.map((j) => j.status),
    ['completed', 'completed', 'completed', 'failed'],
  );
  assert.equal(spawned.length, 2);
  assert.ok(spawned[0].includes('dit=int8'));
  assert.ok(spawned[1].includes('dit=bf16'));
  assert.ok(spawned[1].some((arg) => arg.endsWith('adapter.safetensors:0.4')));
  assert.equal(jobs[0].serverGeneration, jobs[1].serverGeneration);
  assert.equal(jobs[0].params.mode, 'I2VA');
  assert.equal(jobs[1].params.mode, 'T2VA');
  assert.equal(jobs[0].requestParameters.steps, 4);
  assert.equal(jobs[1].params.steps, 2);
  assert.equal(jobs[1].requestParameters.steps, undefined);
  assert.ok(jobs[1].requestParameters.options.includes('knots=1,0.65,0'));
  assert.notEqual(jobs[1].serverGeneration, jobs[2].serverGeneration);
  assert.equal(jobs[0].temporaryAvailable, false);
  for (const job of jobs.slice(0, 3)) {
    assert.ok(job.savedPath);
    assert.equal(path.dirname(job.savedPath), await fs.realpath(path.join(root, 'output')));
    const metadata = await readMetadata(new Blob([await fs.readFile(job.savedPath)]));
    assert.equal(metadata.prompt, job.prompt);
    assert.equal(metadata.params.seed, job.params.seed);
    assert.equal(metadata.params.seed, job.requestParameters.seed);
    assert.equal(metadata.params.steps, job.params.steps);
    assert.equal(metadata.params.advanced.knots, job.params.advanced.knots);
    assert.equal(metadata.params.mode, job.params.mode);
    assert.equal(metadata.preset.label, preset.label);
  }
  const savedUrl = base + '/launcher/saved-videos/one';
  assert.equal((await fetch(savedUrl)).status, 200);
  await fs.unlink(jobs[0].savedPath);
  assert.equal((await fetch(savedUrl)).status, 404);
  await app.close();
  app = await create();
  await listen();
  const state = await request('/launcher/user-state');
  assert.equal(state.history.length, 4);
  const historyFile = path.join(root, 'user', 'history.json');
  const before = await fs.stat(historyFile, { bigint: true });
  for (let i = 0; i < 3; i++) await request('/launcher/jobs');
  await request(
    '/launcher/history',
    'PUT',
    state.history.map((r) => ({ ...r, status: 'queued' })),
  );
  assert.equal((await fs.stat(historyFile, { bigint: true })).mtimeNs, before.mtimeNs);
  assert.deepEqual((await request('/launcher/user-state')).history, state.history);
  assert.ok(state.history.some((j) => j.localId === 'one'));
  assert.equal((await fetch(savedUrl)).status, 404);
  assert.equal((await fetch(base + '/launcher/saved-videos/two')).status, 200);
  assert.equal(app.status().running, false);
  // A request received during a manual startup waits rather than failing busy.
  const starting = app.restart(preset);
  await enqueue('slow');
  await starting;
  for (let i = 0; i < 100; i++) {
    jobs = await request('/launcher/jobs');
    if (jobs.find((j) => j.localId === 'slow')?.status === 'in_progress') break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(jobs.find((j) => j.localId === 'slow').status, 'in_progress');
  const llmConfig = await request('/launcher/llm');
  await fs.writeFile(path.join(config.comfyModels, 'example.gguf'), '');
  const roots = [config.comfyModels];
  const [gguf] = await request('/launcher/llm/models', 'POST', { roots });
  await request('/launcher/llm', 'PUT', { ...llmConfig, roots, model: gguf });
  const denied = await fetch(base + '/launcher/llm/run', {
    method: 'POST',
    body: JSON.stringify({ input: 'test' }),
  });
  assert.equal(denied.status, 400);
  assert.match((await denied.json()).error, /動画処理中/);
  const originalPid = app.status().pid;
  assert.ok(originalPid);
  await enqueue('after-cancel');
  await request('/launcher/jobs/slow', 'DELETE');
  for (let i = 0; i < 150; i++) {
    jobs = await request('/launcher/jobs');
    if (jobs.find((j) => j.localId === 'after-cancel')?.savedPath) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(jobs.find((j) => j.localId === 'slow').error, 'キャンセルしました');
  assert.equal(jobs.find((j) => j.localId === 'after-cancel').status, 'completed');
  assert.equal(spawned.length, 3);
  assert.equal(app.status().pid, originalPid);
  assert.equal((await fetch(base + '/tela/v1/videos/slow')).status, 404);
});
