import { uiSession } from '../launcher/session.mjs';
import { readResponse } from '../webui/src/response.mjs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sessionHeaders } from './fixtures/session.mjs';
import { uiFetch } from './fixtures/session.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createLauncher } from '../launcher/server.mjs';
import { manageCache, temporaryVideo } from '../launcher/cache.mjs';
import { metadataJob } from './fixtures/mp4.mjs';

test('temporary playback is limited to completed managed video files retained by history', async (t) => {
  const user = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-動画 test-'));
  t.after(() => fs.rm(user, { recursive: true, force: true }));
  const tmp = path.join(user, 'tmp');
  const dir = path.join(tmp, 'tela_serve_2147483646_1');
  await fs.mkdir(dir, { recursive: true });
  const job = {
    managed: true,
    status: 'completed',
    telaJobId: 'vid_00000061_12abcdef',
    params: { mode: 'T2VA' },
  };
  const name = job.telaJobId + '.mp4';
  const file = path.join(dir, name);
  await fs.writeFile(file, 'movie');
  for (const patch of [
    { managed: false },
    { status: 'failed' },
    { status: 'in_progress' },
    { params: { mode: 'Image' } },
    { telaJobId: '../other' },
  ])
    assert.equal(await temporaryVideo(user, { ...job, ...patch }), null);
  for (const action of ['shutdown', 'startup']) {
    await manageCache(user, action, [job]);
    assert.equal(await temporaryVideo(user, job), file);
  }
  const duplicate = path.join(tmp, 'tela_serve_2147483646_2');
  await fs.mkdir(duplicate);
  await fs.copyFile(file, path.join(duplicate, name));
  assert.equal(await temporaryVideo(user, job), null);
  await manageCache(user, 'tmp', [job]);
  assert.equal(await temporaryVideo(user, job), null);
  const outside = path.join(user, 'outside');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, name), 'private');
  await fs.symlink(outside, dir, 'junction');
  assert.equal(await temporaryVideo(user, job), null);
});

test('cache cleanup respects live owners, unrelated files, links and explicit weight removal', async (t) => {
  const user = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-cache-'));
  t.after(() => fs.rm(user, { recursive: true, force: true }));
  const write = async (file) => {
    const dest = path.join(user, file);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, '1234');
    return dest;
  };
  const prompt = 'cache/prompts/' + 'a'.repeat(64) + '.blob';
  const weight = 'cache/text-nvfp4-comfy/qwen_nvfp4_v1_323_-456_vis_pre.bin';
  const other = await write('tmp/keep.txt');
  const live = await write('tmp/tela_serve_' + process.pid + '_42/job.mp4');
  await write('tmp/tela_serve_2147483646_13/old.mp4');
  await write(prompt);
  await write(weight);
  await write(prompt + '.tmp.2147483646.1');
  await write(weight + '.tmp.2147483646');
  const unknown = await write('cache/prompts/other.blob');
  const outside = await write('references/input.bin');
  await fs.symlink(
    path.dirname(outside),
    path.join(user, 'tmp/tela_serve_2147483646_14'),
    'junction',
  );
  assert.deepEqual(await manageCache(user), { tmp: 16, prompts: 4, weights: 4 });
  const staleSpill = await write('cache/spill/run_2147483646_1_2/shard_0.spill');
  const liveSpill = await write('cache/spill/run_' + process.pid + '_1_2/shard_1.spill');
  const keep = await write('cache/spill/run_2147483646_1_2/keep.txt');
  await fs.symlink(
    path.dirname(outside),
    path.join(user, 'cache/spill/run_2147483646_2_3'),
    'junction',
  );
  await manageCache(user, 'startup');
  await assert.rejects(fs.access(staleSpill), { code: 'ENOENT' });
  assert.deepEqual(await manageCache(user), { tmp: 8, prompts: 4, weights: 4 });
  await assert.rejects(manageCache(user, '../references'));
  await write('tmp/tela_serve_2147483646_15/job.mp4');
  await write('cache/spill/run_2147483646_1_2/shard_2.spill');
  assert.deepEqual(await manageCache(user, 'shutdown'), { tmp: 8, prompts: 0, weights: 4 });
  await write(prompt);
  assert.deepEqual(await manageCache(user, 'prompts'), { tmp: 8, prompts: 0, weights: 4 });
  assert.deepEqual(await manageCache(user, 'all'), { tmp: 8, prompts: 0, weights: 0 });
  for (const file of [other, live, unknown, outside, keep, liveSpill])
    assert.equal(await fs.readFile(file, 'utf8'), '1234');
});

test('launcher streams SSE, forwards large bodies/ranges and protects local management routes', async (t) => {
  const mock = http.createServer();
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-webui-server-'));
  const reserve = http.createServer();
  reserve.listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise((resolve) => reserve.close(resolve));
  await fs.mkdir(path.join(root, 'dist'));
  await fs.writeFile(path.join(root, 'dist', 'index.html'), '<html>studio</html>');
  await fs.mkdir(path.join(root, 'presets'));
  await fs.writeFile(
    path.join(root, 'launcher.config.json'),
    JSON.stringify({
      telaPath: process.execPath,
      webPort: port,
      telaPort: mock.address().port,
      comfyModels: root,
      telaModels: 'user/data',
      defaultPreset: 'test',
      readyTimeoutMs: 8000,
      folderSources: {},
    }),
  );
  let nativeSecret;
  const app = await createLauncher(root, {
    start: true,
    spawnEngine(exe, args, options) {
      nativeSecret = options.env.TELA_API_KEY;
      assert.equal(options.shell, false);
      assert.ok(nativeSecret && !args.includes(nativeSecret));
      return spawn(
        exe,
        [
          fileURLToPath(new URL('./fixtures/tela-proxy.mjs', import.meta.url)),
          args[2].split(':')[1],
        ],
        options,
      );
    },
    readGpuMemory: async () => ({ usedMiB: 12, totalMiB: 100 }),
  });
  t.after(async () => {
    await app.close();
    mock.closeAllConnections();
    await new Promise((resolve) => mock.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  const duplicate = await createLauncher(root, { start: true, build: true });
  assert.equal(duplicate, null);
  const cache = base + '/launcher/cache';
  assert.deepEqual(await (await uiFetch(cache)).json(), { tmp: 0, prompts: 0, weights: 0 });
  const clear = (scope) => uiFetch(cache, { method: 'DELETE', body: JSON.stringify({ scope }) });
  assert.equal((await clear('../references')).status, 400);
  assert.equal((await clear('all')).status, 409);
  assert.equal((await clear('references')).status, 409);
  const invalid = await uiFetch(base + '/launcher/validate-path', { method: 'POST', body: '{' });
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), {
    error: 'JSONの形式が不正です',
    errorCode: 'serverJson',
  });
  const diagnostics = t.mock.method(console, 'error', () => {});
  const broken = t.mock.method(fs, 'opendir', async () => {
    throw Error('private diagnostic X-API-Key: hidden-secret');
  });
  const failure = await uiFetch(base + '/launcher/browse', { headers: await sessionHeaders(base) });
  broken.mock.restore();
  const detail = diagnostics.mock.calls.at(-1).arguments.join(' ');
  diagnostics.mock.restore();
  assert.match(detail, /private diagnostic.*\n\s+at /);
  assert.doesNotMatch(detail, /hidden-secret/);
  assert.equal(failure.status, 500);
  const message = await failure.json();
  assert.deepEqual(message, {
    error: 'ランチャーの内部処理に失敗しました',
    errorCode: 'serverInternal',
  });
  assert.ok(!message.error.includes('private diagnostic'));
  const denied = t.mock.method(fs, 'opendir', async () => {
    throw Object.assign(Error('private path'), { code: 'EACCES' });
  });
  const forbidden = await uiFetch(base + '/launcher/validate-path', {
    method: 'POST',
    body: JSON.stringify({ path: root }),
  });
  denied.mock.restore();
  assert.equal(forbidden.status, 403);
  assert.ok(!(await forbidden.text()).includes('private path'));
  const llmConfig = await (await uiFetch(base + '/launcher/llm')).json();
  assert.equal(llmConfig.promptSource, 'auto');
  assert.equal(llmConfig.contextSize, 32768);
  await fs.mkdir(path.join(root, 'LLM/system_prompt'), { recursive: true });
  await fs.writeFile(path.join(root, 'LLM/system_prompt/T2VA.txt'), 'Preview {{mode}}');
  const preview = await uiFetch(base + '/launcher/llm/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'T2VA' }),
  });
  assert.equal(preview.status, 200);
  assert.deepEqual(await preview.json(), { prompt: 'Preview T2VA' });
  assert.equal((await uiFetch(base)).headers.get('x-content-type-options'), 'nosniff');
  assert.equal(
    (await uiFetch(base + '/launcher/config', { headers: { Origin: 'https://evil.example' } }))
      .status,
    403,
  );
  const hostileHost = await new Promise((resolve, reject) => {
    http
      .get(base + '/launcher/config', { headers: { Host: 'evil.example' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
      .on('error', reject);
  });
  assert.equal(hostileHost, 403);
  assert.equal(
    (await uiFetch(base + '/launcher/presets/..%5Cbad', { method: 'DELETE' })).status,
    400,
  );
  const status = await (await uiFetch(base + '/launcher/status')).json();
  assert.equal(status.external, true);
  const defaults = await (await uiFetch(base + '/launcher/defaults')).json();
  assert.deepEqual(defaults, { steps: null, cfg: null, sampler: null, model: null });
  assert.deepEqual(status.memory.gpu, { usedMiB: 12, totalMiB: 100 });
  assert.ok(status.memory.ramTotalBytes > 0);
  assert.ok(
    status.memory.ramUsedBytes >= 0 && status.memory.ramUsedBytes <= status.memory.ramTotalBytes,
  );
  assert.equal(
    (await uiFetch(base + '/launcher/stop', { method: 'POST', body: '{}' })).status,
    400,
  );
  const config = await (await uiFetch(base + '/launcher/config')).json();
  const vaePreset = { ...metadataJob.preset, name: 'vae-test' };
  for (const [preset, seed, reason, size = metadataJob.params.size, megapixels] of [
    [{ ...vaePreset, extraFlags: ['--allow-local-paths'] }, 42, /extraFlags/],
    [vaePreset, 0, /乱数/],
    [vaePreset, 43, /一致/],
    [vaePreset, 42, /解像度/, '2016x2016'],
    [vaePreset, 42, /解像度/, metadataJob.params.size, 4],
  ]) {
    const rejected = await uiFetch(base + '/launcher/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preset,
        record: {
          ...metadataJob,
          localId: 'rejected',
          params: { ...metadataJob.params, megapixels },
        },
        payload: { prompt: 'test', seed, size },
      }),
    });
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json()).error, reason);
  }
  assert.deepEqual(await (await uiFetch(base + '/launcher/jobs')).json(), []);
  assert.equal(
    (
      await uiFetch(base + '/launcher/presets/vae-test', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(vaePreset),
      })
    ).status,
    200,
  );
  const savedPreset = (await (await uiFetch(base + '/launcher/presets')).json()).find(
    (preset) => preset.name === 'vae-test',
  );
  assert.equal(savedPreset.videoVae, vaePreset.videoVae);
  assert.equal(savedPreset.audioVae, vaePreset.audioVae);
  assert.deepEqual(await (await uiFetch(base + '/launcher/user-state')).json(), {
    generation: null,
    history: null,
    historyLimits: { video: 5, image: 5 },
    preferences: null,
  });
  const reference = await (
    await uiFetch(base + '/launcher/references', {
      method: 'POST',
      body: 'private reference bytes',
    })
  ).json();
  const referenceResponse = await uiFetch(base + '/launcher/references/' + reference.storageKey);
  assert.equal(referenceResponse.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(await referenceResponse.text(), 'private reference bytes');
  const generation = {
    version: 1,
    prompt: 'private prompt',
    params: { seed: 123 },
    refs: [{ storageKey: reference.storageKey, name: 'ref.png', kind: 'picture' }],
  };
  for (const [route, value] of [
    ['generation', generation],
    [
      'history',
      [
        {
          localId: 'private-job',
          status: 'completed',
          prompt: 'test',
          params: metadataJob.params,
          refs: [],
        },
      ],
    ],
    ['preferences', { autoSave: false }],
  ]) {
    assert.equal(
      (
        await uiFetch(base + '/launcher/' + route, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(value),
        })
      ).status,
      200,
    );
  }
  const userState = await (await uiFetch(base + '/launcher/user-state')).json();
  assert.equal(userState.generation.prompt, 'private prompt');
  assert.equal(userState.preferences.autoSave, false);
  const preferences = (value) =>
    uiFetch(base + '/launcher/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    });
  const readPrefs = async () =>
    (await (await uiFetch(base + '/launcher/user-state')).json()).preferences;
  assert.equal(userState.preferences.language, 'ja');
  const localeDir = path.join(root, 'webui', 'src', 'locales');
  await fs.mkdir(localeDir, { recursive: true });
  await fs.copyFile(
    new URL('../webui/src/locales/en.json', import.meta.url),
    path.join(localeDir, 'en.json'),
  );
  assert.ok((await preferences({ language: 'en' })).ok);
  assert.deepEqual(await readPrefs(), { autoSave: false, embedMetadata: true, language: 'en' });
  assert.ok((await preferences({ autoSave: true, embedMetadata: true })).ok);
  assert.equal((await readPrefs()).language, 'en');
  assert.equal((await preferences({ language: 'invalid' })).ok, false);
  assert.equal((await readPrefs()).language, 'en');
  const extra = { locale: 'fr', name: 'Français', text: { save: 'Enregistrer' }, help: {} };
  await fs.writeFile(path.join(localeDir, 'another.json'), JSON.stringify(extra));
  const localized = await (await uiFetch(base + '/launcher/user-state?locales=1')).json();
  assert.deepEqual(
    localized.locales.find((c) => c.locale === 'fr'),
    extra,
  );
  assert.equal((await preferences({ autoSave: true, videoPreview: 'off' })).ok, false);
  assert.ok((await preferences({ autoSave: true, videoPreview: false })).ok);
  assert.ok((await preferences({ language: 'fr' })).ok);
  assert.equal((await readPrefs()).videoPreview, false);
  assert.equal((await readPrefs()).language, 'fr');
  assert.equal(userState.history[0].localId, 'private-job');
  assert.equal(
    JSON.parse(await fs.readFile(path.join(root, 'user', 'generation.json'), 'utf8')).params.seed,
    123,
  );
  const saveDirectory = path.join(root, 'exports');
  assert.equal(
    (
      await uiFetch(base + '/launcher/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...config, saveDirectory: 'exports' }),
      })
    ).status,
    200,
  );
  assert.equal((await fetch(base + '/tela/health')).status, 503);
  const headers = await sessionHeaders(base);
  for (const h of [
    {},
    { Origin: base },
    { 'X-Tela-Session': headers['X-Tela-Session'] },
    { Origin: base, 'X-Tela-Session': 'invalid' },
    { ...headers, Origin: 'http://localhost:5173' },
  ])
    assert.equal(
      (await fetch(base + '/launcher/config', { method: 'PUT', headers: h, body: '{}' })).status,
      403,
    );
  assert.equal((await fetch(base + '/launcher/browse')).status, 403);
  assert.equal((await fetch(base + '/launcher/browse', { headers })).status, 200);
  assert.equal(
    (
      await uiFetch(base + '/launcher/config', {
        method: 'PUT',
        body: JSON.stringify({ ...config, telaPath: 'other.exe' }),
      })
    ).status,
    400,
  );
  assert.equal((await (await fetch(base + '/launcher/config')).json()).telaPath, process.execPath);
  await new Promise((resolve) => mock.close(resolve));
  const orphan = await (
    await uiFetch(base + '/launcher/references', { method: 'POST', body: 'orphan' })
  ).json();
  const refFile = (key) => path.join(root, 'user', 'references', key + '.bin');
  await fs.utimes(refFile(orphan.storageKey), 100, 100);
  await fs.utimes(refFile(reference.storageKey), 100, 100);
  assert.equal((await clear('all')).status, 200);
  await fs.access(refFile(orphan.storageKey));
  assert.deepEqual(await (await clear('references')).json(), { removed: 1 });
  await fs.access(refFile(reference.storageKey));
  await assert.rejects(fs.access(refFile(orphan.storageKey)), { code: 'ENOENT' });
  await fs.mkdir(path.join(root, 'diffusion_models'));
  await fs.writeFile(path.join(root, 'diffusion_models', '日本語 model.safetensors'), 'dummy');
  await app.restart({
    ...vaePreset,
    checkpoint: '日本語 model.safetensors',
    quant: { dit: 'int8' },
    loras: [],
    videoVae: '',
    audioVae: '',
  });
  for (const route of ['/launcher/status', '/launcher/logs']) {
    const text = await (await fetch(base + route)).text();
    assert.ok(!text.includes(nativeSecret) && !text.includes(headers['X-Tela-Session']));
  }
  const savedResponse = await uiFetch(base + '/launcher/save-output', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      directory: '../ignored',
      job: {
        telaJobId: 'save_job',
        status: 'completed',
        createdAt: Date.now(),
        params: { seed: 0 },
        prompt: 'test',
      },
    }),
  });
  assert.equal(savedResponse.status, 400);
  const forged = await uiFetch(base + '/launcher/history', {
    method: 'PUT',
    body: JSON.stringify([
      {
        localId: 'private-job',
        status: 'completed',
        params: { mode: 'Image' },
        preset: { type: 'video' },
      },
    ]),
  });
  assert.equal(forged.status, 400);
  const metaResponse = await uiFetch(base + '/launcher/save-output', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      embedMetadata: true,
      job: { ...metadataJob, telaJobId: 'meta_job', status: 'completed', createdAt: Date.now() },
    }),
  });
  assert.equal(metaResponse.status, 400);
  await assert.rejects(fs.stat(saveDirectory), { code: 'ENOENT' });
  assert.equal(
    JSON.parse(await fs.readFile(path.join(root, 'user', 'launcher.config.json'), 'utf8'))
      .saveDirectory,
    'exports',
  );
  const sse = await uiFetch(base + '/tela/v1/videos/job/events');
  const reader = sse.body.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  assert.match(first, /progress/);
  assert.doesNotMatch(first, /completed/);
  let rest = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    rest += new TextDecoder().decode(chunk.value);
  }
  assert.match(rest, /completed/);
  const big = 'x'.repeat(3 * 1024 * 1024);
  const forwarded = await (
    await uiFetch(base + '/tela/v1/videos', { method: 'POST', body: big })
  ).json();
  assert.equal(forwarded.bytes, big.length);
  const range = await uiFetch(base + '/tela/v1/videos/job/content', {
    headers: {
      Range: 'bytes=0-2',
      Authorization: 'Bearer browser',
      Cookie: 'browser=1',
      'X-API-Key': 'browser',
      'X-Tela-Session': 'private',
    },
  });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), 'bytes=0-2');
});

test('origin and browser metadata restrict token issuance and sessions rotate', () => {
  const prod = uiSession(5174),
    dev = uiSession(5174, true);
  const req = {
    method: 'POST',
    headers: { host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173', 'x-tela-ui': '1' },
  };
  assert.equal(prod(req, '/launcher/session'), false);
  assert.ok(dev(req, '/launcher/session').token);
  req.headers.host = '127.0.0.1:5174';
  assert.equal(prod(req, '/launcher/session'), false);
  req.headers.origin = 'http://127.0.0.1:5174';
  req.headers['x-tela-session'] = prod(req, '/launcher/session').token;
  assert.equal(prod(req, '/launcher/jobs'), true);
  assert.equal(uiSession(5174)(req, '/launcher/jobs'), false);
  for (const site of ['cross-site', 'same-site', 'none']) {
    req.headers['sec-fetch-site'] = site;
    assert.equal(prod(req, '/launcher/session'), false);
    assert.equal(prod(req, '/launcher/jobs'), false);
  }
});
test('HTTP response reader handles plain text, HTML, empty errors and both JSON formats', async () => {
  for (const text of ['<html>failure</html>', 'failure', ''])
    await assert.rejects(readResponse(new Response(text, { status: 502 })), /HTTP 502/);
  for (const error of ['bad input', { message: 'bad input' }])
    await assert.rejects(
      readResponse(new Response(JSON.stringify({ error }), { status: 400 })),
      /bad input/,
    );
  await assert.rejects(readResponse(new Response('html')), /invalid JSON/);
});

test('unrelated listener is not treated as an existing WebUI', async (t) => {
  const { listen } = await import('../launcher/listen.mjs');
  const unrelated = http.createServer((req, res) => res.writeHead(200).end());
  unrelated.listen(0, '127.0.0.1');
  await once(unrelated, 'listening');
  t.after(() => unrelated.close());
  await assert.rejects(listen(http.createServer(), unrelated.address().port), /使用中/);
});

test('UI fingerprint detects source changes without Git or a version bump', async (t) => {
  const { uiCurrent, uiFingerprint } = await import('../scripts/ui-build.mjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela 画面-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const name of ['dist', 'webui/src', 'shared'])
    await fs.mkdir(path.join(root, name), { recursive: true });
  const index = path.join(root, 'dist/index.html');
  await fs.writeFile(index, 'ok');
  assert.equal(await uiCurrent(root), false);
  const stamp = async () =>
    fs.writeFile(path.join(root, 'dist/.ui-build'), await uiFingerprint(root));
  for (const file of ['webui/src/App.tsx', 'shared/job-state.mjs', 'webui/package.json']) {
    const source = path.join(root, file);
    await fs.writeFile(source, 'v1');
    await stamp();
    assert.equal(await uiCurrent(root), true);
    await fs.writeFile(source, 'v2');
    assert.equal(await uiCurrent(root), false);
  }
  await stamp();
  await fs.unlink(index);
  assert.equal(await uiCurrent(root), false);
});
