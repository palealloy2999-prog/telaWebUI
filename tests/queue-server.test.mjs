import { submitNative } from '../launcher/native-submit.mjs';
import { createRuntimeConfig } from '../launcher/runtime-config.mjs';
import { uiFetch } from './fixtures/session.mjs';
import { referenceBody } from '../launcher/reference-body.mjs';
import { storeReference } from '../launcher/user-data.mjs';
import { Readable } from 'node:stream';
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
import { createEngineLock } from '../launcher/engine-lock.mjs';
import { metadataJob } from './fixtures/mp4.mjs';
import { readMetadata } from '../shared/mp4-metadata.mjs';
import { buildRequest } from '../webui/src/request.mjs';
import { upscaleDefaults, upscaleSize } from '../shared/upscale.mjs';
import { createUpscale } from '../launcher/upscale.mjs';

test('engine lock reserves immediately, hands off in order and releases after errors', async () => {
  const lock = createEngineLock();
  const events = [];
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const first = lock.run(async () => {
    events.push('start');
    await gate;
    throw Error('startup failed');
  });
  assert.equal(lock.busy, true);
  const second = lock.run(async () => {
    assert.equal(lock.busy, true);
    events.push('prepare');
    await Promise.resolve();
    events.push('ready');
  });
  const third = lock.run(() => events.push('stop'));
  assert.deepEqual(events, ['start']);
  release();
  await Promise.all([assert.rejects(first, /startup failed/), second, third]);
  assert.deepEqual(events, ['start', 'prepare', 'ready', 'stop']);
  assert.equal(lock.busy, false);
});

test('upscale catalog uses local defaults, checks decoder scale and refuses ambiguous or injected names', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-upscale-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const catalog = createUpscale(root);
  assert.deepEqual(await catalog.settings(), { folders: upscaleDefaults, choices: [] });
  const model = 'relayvsr_x4_lightx2v_int8_convrot.safetensors';
  const vae = 'relayvsr_flash_vae_x4_fp16.safetensors';
  for (const folder of Object.values(upscaleDefaults))
    await fs.mkdir(path.join(root, folder), { recursive: true });
  const dir = path.join(root, upscaleDefaults.models);
  await fs.writeFile(path.join(dir, model), '');
  for (const name of [vae, vae.replace('x4', 'x2')])
    await fs.writeFile(path.join(root, upscaleDefaults.vaes, name), '');
  const selected = { model, vae, scale: 4 };
  assert.deepEqual((await catalog.settings()).choices, [
    { name: model, fixed: 4, decoders: [vae] },
  ]);
  const scans = t.mock.method(fs, 'opendir');
  assert.match(await catalog.resolve(selected), /:x4:vae=/);
  await catalog.resolve(selected);
  assert.equal(scans.mock.callCount(), 2);
  scans.mock.restore();
  assert.equal(upscaleSize('1024x576', 1.5), '1536 × 864');
  assert.equal(upscaleSize('1024x576', 2), '2048 × 1152');
  for (const change of [
    { scale: 2 },
    { model: '../' + model },
    { vae: 'C:/' + vae },
    { model: model + ':vae=' + vae },
    { vae: 'other.safetensors' },
  ])
    await assert.rejects(catalog.resolve({ ...selected, ...change }));
  await fs.mkdir(path.join(dir, 'sub'));
  await fs.writeFile(path.join(dir, 'sub', model), '');
  await assert.rejects(catalog.resolve(selected), /ambiguous/);
});

test('fork preview frames are opt-in at native submission and never mutate the job', async () => {
  const payload = Object.freeze({ preview: 'vae:fps=6', refs: [] });
  const nativeRequest = (_url, _method, body) => body;
  const fork = { nativeRequest, telaFork: true };
  assert.equal((await submitNative(fork, payload, null, 'video')).preview_frames, 6);
  assert.equal(
    (await submitNative({ nativeRequest }, payload, null, 'video')).preview_frames,
    undefined,
  );
  assert.equal((await submitNative(fork, { refs: [] }, null, 'video')).preview_frames, undefined);
  assert.equal(payload.preview_frames, undefined);
});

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
    imageSaveDirectory: 'pictures',
  };
  const fork = createRuntimeConfig({ root, stored: config, telaFork: true });
  assert.equal(fork.current.telaPath, 'runtime/tela-fork/bin/tela.exe');
  assert.equal(fork.snapshot().telaPath, process.execPath);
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
    const response = await uiFetch(base + route, {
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
  const upscale = {
    model: 'seedvr2_7b_int8_convrot.safetensors',
    vae: 'seedvr2_ema_vae_fp16.safetensors',
    scale: 2,
  };
  await model('upscale/nested', upscale.model);
  await model('decoders', upscale.vae);
  const folders = { models: 'models/upscale', vaes: path.join(config.comfyModels, 'decoders') };
  const settings = await request('/launcher/upscale', 'PUT', folders);
  assert.deepEqual(settings.choices, [{ name: upscale.model, fixed: 0, decoders: [upscale.vae] }]);
  const upload = await uiFetch(base + '/launcher/references', {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: Buffer.alloc(3 * 1024 * 1024 + 1, 7),
  });
  assert.equal(upload.status, 200);
  const { storageKey } = await upload.json();
  const stored = { storageKey, type: 'image/png' };
  async function enqueue(id, p = preset, model = '', mode = 'I2VA', selection = undefined) {
    const params = { ...metadataJob.params, model, mode, steps: 4, upscale: selection };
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
        refs.map(() => stored),
        refs,
      ),
      autoSave: true,
      embedMetadata: true,
    });
  }
  // Hold the model lookup in queue.prepare, after admission but before spawn.
  const realpath = fs.realpath;
  const gate = Promise.withResolvers();
  const preparing = Promise.withResolvers();
  const lookup = t.mock.method(fs, 'realpath', async (file, ...args) => {
    if (file === config.comfyModels && app.status().busy) {
      preparing.resolve();
      await gate.promise;
    }
    return realpath(file, ...args);
  });
  try {
    await enqueue('one');
    await Promise.race([
      preparing.promise,
      new Promise((_, reject) => setTimeout(() => reject(Error('prepare timeout')), 3000).unref()),
    ]);
    assert.equal(app.status().busy, true);
    assert.equal(spawned.length, 0);
    await assert.rejects(app.restart(preset), /操作中/);
    await assert.rejects(app.stop(true), /操作中/);
  } finally {
    lookup.mock.restore();
    gate.resolve();
  }
  assert.ok(!JSON.stringify(await request('/launcher/jobs')).includes(storageKey));
  await enqueue('two', { ...preset, defaults: { advanced: { knots: '1,0.65,0' } } }, '', 'T2VA');
  const changed = { ...preset, loras: [{ file: 'adapter.safetensors', strength: 0.4 }] };
  await enqueue('three', changed, 'second.safetensors', 'I2VA', upscale);
  await request('/launcher/upscale', 'PUT', upscaleDefaults);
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
  assert.ok(!spawned[0].includes('--upscaler'));
  assert.ok(spawned[1].includes('--upscaler'));
  assert.equal(
    spawned[1][spawned[1].indexOf('--upscaler') + 1],
    path.join(config.comfyModels, 'upscale', 'nested', upscale.model) +
      ':x2:vae=' +
      path.join(folders.vaes, upscale.vae),
  );
  assert.deepEqual(jobs[2].params.upscale, upscale);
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
    assert.ok(job.savedPath, job.localId + ' ' + job.saveError);
    assert.equal(path.dirname(job.savedPath), await fs.realpath(path.join(root, 'output')));
    const metadata = await readMetadata(new Blob([await fs.readFile(job.savedPath)]));
    assert.equal(metadata.prompt, job.prompt);
    assert.equal(metadata.params.seed, job.params.seed);
    assert.equal(metadata.params.seed, job.requestParameters.seed);
    assert.equal(metadata.params.steps, job.params.steps);
    assert.equal(metadata.params.advanced.knots, job.params.advanced.knots);
    assert.equal(metadata.params.mode, job.params.mode);
    assert.deepEqual(metadata.params.upscale, job.params.upscale);
    assert.ok(!JSON.stringify(metadata).includes('decoders'));
    assert.equal(metadata.preset.label, preset.label);
    if (job.localId === 'three') assert.equal(metadata.preset.checkpoint, 'second.safetensors');
  }
  const latest = jobs.find((j) => j.localId === 'three');
  for (const embedMetadata of [false, true]) {
    const saved = await request('/launcher/save-output', 'POST', {
      job: { ...latest, prompt: 'changed' },
      embedMetadata,
    });
    const meta = await readMetadata(new Blob([await fs.readFile(saved.savedPath)]));
    assert.equal(meta?.prompt, embedMetadata ? latest.prompt : undefined);
  }
  const forged = await uiFetch(base + '/launcher/save-output', {
    method: 'POST',
    body: JSON.stringify({ job: { ...latest, preset: { type: 'image' } } }),
  });
  assert.equal(forged.status, 400);
  const savedUrl = base + '/launcher/saved-videos/one';
  const partial = await uiFetch(savedUrl, { headers: { Range: 'bytes=0-3' } });
  assert.equal(partial.status, 206);
  assert.equal((await partial.arrayBuffer()).byteLength, 4);
  assert.equal(
    (await uiFetch(savedUrl, { headers: { Origin: 'https://evil.example' } })).status,
    403,
  );
  assert.equal((await uiFetch(base + '/launcher/saved-videos/unknown')).status, 404);
  assert.equal((await uiFetch(savedUrl)).status, 200);
  await fs.unlink(jobs[0].savedPath);
  assert.equal((await uiFetch(savedUrl)).status, 404);
  await app.close();
  app = await create();
  await listen();
  const state = await request('/launcher/user-state');
  assert.equal(state.history.length, 3);
  assert.equal(state.history.find((job) => job.localId === 'one').refs[0].storageKey, storageKey);
  const retained = path.join(root, 'user', 'references', storageKey + '.bin');
  await fs.utimes(retained, 100, 100);
  assert.deepEqual(await request('/launcher/cache', 'DELETE', { scope: 'references' }), {
    removed: 0,
  });
  await fs.access(retained);
  assert.ok(state.history.every((j) => j.status === 'completed'));
  const historyFile = path.join(root, 'user', 'history.json');
  const before = await fs.stat(historyFile, { bigint: true });
  for (let i = 0; i < 3; i++) await request('/launcher/jobs');
  const stale = await uiFetch(base + '/launcher/history', {
    method: 'PUT',
    body: JSON.stringify(state.history.map((r) => ({ ...r, status: 'queued' }))),
  });
  assert.equal(stale.status, 400);
  assert.equal((await fs.stat(historyFile, { bigint: true })).mtimeNs, before.mtimeNs);
  assert.deepEqual((await request('/launcher/user-state')).history, state.history);
  assert.ok(state.history.some((j) => j.localId === 'one'));
  assert.equal((await uiFetch(savedUrl)).status, 404);
  assert.equal((await uiFetch(base + '/launcher/saved-videos/two')).status, 200);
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
  const currentConfig = await request('/launcher/config');
  for (const patch of [{ comfyModels: root }, { folderSources: { vae: 'other' } }]) {
    const blocked = await uiFetch(base + '/launcher/config', {
      method: 'PUT',
      body: JSON.stringify({ ...currentConfig, ...patch }),
    });
    assert.equal(blocked.status, 400);
    assert.match((await blocked.json()).error, /モデル/);
  }
  assert.deepEqual(await request('/launcher/config'), currentConfig);
  await request('/launcher/config', 'PUT', currentConfig);
  const llmConfig = await request('/launcher/llm');
  await fs.writeFile(path.join(config.comfyModels, 'example.gguf'), '');
  const roots = [config.comfyModels];
  const [gguf] = await request('/launcher/llm/models', 'POST', { roots });
  await request('/launcher/llm', 'PUT', { ...llmConfig, roots, model: gguf });
  const denied = await uiFetch(base + '/launcher/llm/run', {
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
    // Persistence trims the in-memory queue asynchronously after the file is saved.
    if (
      jobs.find((j) => j.localId === 'after-cancel')?.savedPath &&
      !jobs.some((j) => j.localId === 'slow')
    )
      break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(!jobs.some((j) => j.localId === 'slow'));
  assert.equal(jobs.find((j) => j.localId === 'after-cancel').status, 'completed');
  assert.equal(spawned.length, 3);
  assert.equal(app.status().pid, originalPid);
  assert.equal((await uiFetch(base + '/tela/v1/videos/slow')).status, 404);
  const { readPng } = await import('../shared/png-metadata.mjs');
  await model('vae', 'picture.safetensors');
  const still = {
    ...preset,
    type: 'image',
    videoVae: 'picture.safetensors',
    imageVae: 'picture.safetensors',
  };
  for (const id of ['plain', 'edit']) {
    const params = { ...metadataJob.params, mode: 'Image', frames: 1, seed: 42, audio: 'none' };
    const refs = id === 'plain' ? [] : metadataJob.refs;
    await request('/launcher/jobs', 'POST', {
      record: { localId: id, params, refs, createdAt: Date.now() },
      preset: still,
      payload: buildRequest(
        id,
        params,
        refs.map(() => stored),
        refs,
      ),
      autoSave: true,
      embedMetadata: true,
    });
  }
  for (let i = 0; i < 160; i++) {
    jobs = await request('/launcher/jobs');
    if (jobs.find((j) => j.localId === 'edit')?.savedPath) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  for (const id of ['plain', 'edit']) {
    const record = jobs.find((j) => j.localId === id);
    assert.equal(record.status, 'completed', record.error);
    assert.equal(path.dirname(record.savedPath), path.join(root, 'pictures'));
    const file = await uiFetch(base + '/launcher/saved-videos/' + id);
    assert.equal(file.headers.get('content-type'), 'image/png');
    assert.equal((await readPng(await file.blob())).prompt, id);
  }
  assert.ok(spawned.at(-1).includes('--image-vae'));
  assert.ok(spawned.at(-1).includes('--video-vae'));
  assert.ok(!spawned.at(-1).includes('--video-vae-decode'));
  const oldFile = jobs.find((j) => j.localId === 'plain').savedPath;
  const read = async (name) => JSON.parse(await fs.readFile(path.join(root, 'user', name), 'utf8'));
  const limits = { video: 2, image: 1 };
  assert.deepEqual(await request('/launcher/history-limits', 'PUT', limits), limits);
  assert.equal((await read('history.json')).length, 2);
  assert.deepEqual(
    (await read('image-history.json')).map((j) => j.localId),
    ['edit'],
  );
  assert.equal(
    (await request('/launcher/jobs')).some((j) => j.localId === 'plain'),
    false,
  );
  assert.equal((await read('saved-videos.json')).plain, undefined);
  assert.ok((await fs.stat(oldFile)).isFile());
  await request('/launcher/history-limits', 'PUT', { video: 2, image: 0 });
  assert.deepEqual(await read('image-history.json'), []);
  await request('/launcher/history-limits', 'PUT', { video: 2, image: 5 });
  assert.deepEqual(await read('image-history.json'), []);
  await request('/launcher/history-limits', 'PUT', { video: 2, image: 0 });
  await app.close();
  app = await create();
  await listen();
  const after = await request('/launcher/user-state');
  assert.deepEqual(after.historyLimits, { video: 2, image: 0 });
  assert.equal(after.history.length, 2);
  assert.ok(after.history.every((j) => j.preset.type !== 'image' && j.status === 'completed'));
  assert.ok((await fs.stat(oldFile)).isFile());
});
test('stored references stream exact native JSON in order and refuse missing or changed files', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-ref-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const refs = [];
  const expected = [];
  for (const [i, type] of ['image/png', 'video/mp4', 'audio/wav'].entries()) {
    const bytes = Buffer.alloc(300000 + i, 201 + i);
    const { storageKey } = await storeReference(dir, Readable.from([bytes]));
    refs.push({ storageKey, type });
    expected.push('data:' + type + ';base64,' + bytes.toString('base64'));
  }
  const prompt = '日本語 "test"';
  for (const kind of ['image', 'video']) {
    const count = kind === 'image' ? 1 : 3;
    const payload = { prompt, refs: refs.slice(0, count) };
    assert.ok(JSON.stringify(payload).length < 512);
    const body = await referenceBody(dir, payload, kind);
    const chunks = [];
    for await (const chunk of body.stream()) {
      assert.ok(chunk.length <= 128 * 1024);
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks);
    assert.equal(data.length, body.length);
    assert.deepEqual(JSON.parse(data), {
      prompt,
      [kind === 'image' ? 'image' : 'refs']: expected.slice(0, count),
    });
  }
  const payload = { prompt, refs };
  const file = path.join(dir, 'references', refs[0].storageKey + '.bin');
  await fs.writeFile(file, Buffer.alloc(300000));
  const body = await referenceBody(dir, payload, 'video');
  await assert.rejects(async () => {
    for await (const chunk of body.stream()) assert.ok(chunk.length);
  }, /変更/);
  await fs.unlink(file);
  await assert.rejects(referenceBody(dir, payload, 'video'), { code: 'ENOENT' });
  await assert.rejects(referenceBody(dir, { prompt, refs: [{ storageKey: '../other' }] }, 'video'));
});
