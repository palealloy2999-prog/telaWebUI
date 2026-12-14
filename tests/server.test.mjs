import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createLauncher } from '../launcher/server.mjs';
import { manageCache } from '../launcher/cache.mjs';
import { mp4, metadataJob } from './fixtures/mp4.mjs';
import { readMetadata } from '../shared/mp4-metadata.mjs';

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
  await manageCache(user, 'startup');
  assert.deepEqual(await manageCache(user), { tmp: 4, prompts: 4, weights: 4 });
  await assert.rejects(manageCache(user, '../references'));
  assert.deepEqual(await manageCache(user, 'prompts'), { tmp: 4, prompts: 0, weights: 4 });
  assert.deepEqual(await manageCache(user, 'all'), { tmp: 4, prompts: 0, weights: 0 });
  for (const file of [other, live, unknown, outside])
    assert.equal(await fs.readFile(file, 'utf8'), '1234');
});

test('launcher streams SSE, forwards large bodies/ranges and protects local management routes', async (t) => {
  const mock = http.createServer(async (req, res) => {
    if (req.url === '/v1/videos/job/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('event: progress\ndata: {"progress":1}\n\n');
      setTimeout(() => res.end('event: completed\ndata: {"progress":100}\n\n'), 180);
    } else if (req.url === '/v1/videos' && req.method === 'POST') {
      let n = 0;
      for await (const b of req) n += b.length;
      res.end(JSON.stringify({ bytes: n }));
    } else if (req.url === '/v1/videos/job/content') {
      res.writeHead(206, { 'Content-Range': 'bytes 0-2/8' });
      res.end(req.headers.range);
    } else if (req.url === '/v1/videos/meta_job/content') {
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      res.end(Buffer.from(await mp4().arrayBuffer()));
    } else if (req.url === '/v1/videos/save_job/content') {
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      res.end('mock mp4');
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ready":true,"jobs_queued":0,"jobs_in_progress":0}');
    }
  });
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
      telaPath: 'missing.exe',
      webPort: port,
      telaPort: mock.address().port,
      comfyModels: root,
      telaModels: 'user/data',
      defaultPreset: 'test',
      readyTimeoutMs: 1000,
      folderSources: {},
    }),
  );
  const app = await createLauncher(root, {
    readGpuMemory: async () => ({ usedMiB: 12, totalMiB: 100 }),
  });
  app.server.listen(port, '127.0.0.1');
  await once(app.server, 'listening');
  t.after(async () => {
    await app.close();
    mock.closeAllConnections();
    await new Promise((resolve) => mock.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  const cache = base + '/launcher/cache';
  assert.deepEqual(await (await fetch(cache)).json(), { tmp: 0, prompts: 0, weights: 0 });
  const clear = (scope) => fetch(cache, { method: 'DELETE', body: JSON.stringify({ scope }) });
  assert.equal((await clear('../references')).status, 400);
  assert.equal((await clear('all')).status, 409);
  const llmConfig = await (await fetch(base + '/launcher/llm')).json();
  assert.equal(llmConfig.promptSource, 'auto');
  assert.equal(llmConfig.contextSize, 32768);
  await fs.mkdir(path.join(root, 'LLM/system_prompt'), { recursive: true });
  await fs.writeFile(path.join(root, 'LLM/system_prompt/T2VA.txt'), 'Preview {{mode}}');
  const preview = await fetch(base + '/launcher/llm/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'T2VA' }),
  });
  assert.equal(preview.status, 200);
  assert.deepEqual(await preview.json(), { prompt: 'Preview T2VA' });
  assert.equal((await fetch(base)).headers.get('x-content-type-options'), 'nosniff');
  assert.equal(
    (await fetch(base + '/launcher/config', { headers: { Origin: 'https://evil.example' } }))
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
    (await fetch(base + '/launcher/presets/..%5Cbad', { method: 'DELETE' })).status,
    400,
  );
  const status = await (await fetch(base + '/launcher/status')).json();
  assert.equal(status.external, true);
  const defaults = await (await fetch(base + '/launcher/defaults')).json();
  assert.deepEqual(defaults, { steps: null, cfg: null, sampler: null, model: null });
  assert.deepEqual(status.memory.gpu, { usedMiB: 12, totalMiB: 100 });
  assert.ok(status.memory.ramTotalBytes > 0);
  assert.ok(
    status.memory.ramUsedBytes >= 0 && status.memory.ramUsedBytes <= status.memory.ramTotalBytes,
  );
  assert.equal((await fetch(base + '/launcher/stop', { method: 'POST', body: '{}' })).status, 400);
  const config = await (await fetch(base + '/launcher/config')).json();
  const vaePreset = { ...metadataJob.preset, name: 'vae-test' };
  for (const [preset, seed, reason] of [
    [{ ...vaePreset, extraFlags: ['--allow-local-paths'] }, 42, /extraFlags/],
    [vaePreset, 0, /乱数/],
    [vaePreset, 43, /一致/],
  ]) {
    const rejected = await fetch(base + '/launcher/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        preset,
        record: { ...metadataJob, localId: 'rejected' },
        payload: { prompt: 'test', seed },
      }),
    });
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json()).error, reason);
  }
  assert.deepEqual(await (await fetch(base + '/launcher/jobs')).json(), []);
  assert.equal(
    (
      await fetch(base + '/launcher/presets/vae-test', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(vaePreset),
      })
    ).status,
    200,
  );
  const savedPreset = (await (await fetch(base + '/launcher/presets')).json()).find(
    (preset) => preset.name === 'vae-test',
  );
  assert.equal(savedPreset.videoVae, vaePreset.videoVae);
  assert.equal(savedPreset.audioVae, vaePreset.audioVae);
  assert.deepEqual(await (await fetch(base + '/launcher/user-state')).json(), {
    generation: null,
    history: null,
    preferences: null,
  });
  const reference = await (
    await fetch(base + '/launcher/references', {
      method: 'POST',
      body: 'private reference bytes',
    })
  ).json();
  const referenceResponse = await fetch(base + '/launcher/references/' + reference.storageKey);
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
    ['history', [{ localId: 'private-job' }]],
    ['preferences', { autoSave: false }],
  ]) {
    assert.equal(
      (
        await fetch(base + '/launcher/' + route, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(value),
        })
      ).status,
      200,
    );
  }
  const userState = await (await fetch(base + '/launcher/user-state')).json();
  assert.equal(userState.generation.prompt, 'private prompt');
  assert.equal(userState.preferences.autoSave, false);
  const preferences = (value) =>
    fetch(base + '/launcher/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    });
  const readPrefs = async () =>
    (await (await fetch(base + '/launcher/user-state')).json()).preferences;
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
  const localized = await (await fetch(base + '/launcher/user-state?locales=1')).json();
  assert.deepEqual(
    localized.locales.find((c) => c.locale === 'fr'),
    extra,
  );
  assert.ok((await preferences({ language: 'fr' })).ok);
  assert.equal((await readPrefs()).language, 'fr');
  assert.equal(userState.history[0].localId, 'private-job');
  assert.equal(
    JSON.parse(await fs.readFile(path.join(root, 'user', 'generation.json'), 'utf8')).params.seed,
    123,
  );
  const saveDirectory = path.join(root, 'exports');
  assert.equal(
    (
      await fetch(base + '/launcher/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...config, saveDirectory: 'exports' }),
      })
    ).status,
    200,
  );
  const savedResponse = await fetch(base + '/launcher/save-output', {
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
  assert.equal(savedResponse.status, 200);
  const saved = await savedResponse.json();
  assert.equal(path.dirname(saved.savedPath), await fs.realpath(saveDirectory));
  assert.equal(await fs.readFile(saved.savedPath, 'utf8'), 'mock mp4');
  const savedVideo = await fetch(base + '/launcher/saved-videos/save_job', {
    headers: { Range: 'bytes=0-3' },
  });
  assert.equal(savedVideo.status, 206);
  assert.equal(await savedVideo.text(), 'mock');
  assert.equal((await fetch(base + '/launcher/saved-videos/unknown')).status, 404);
  assert.equal(
    (
      await fetch(base + '/launcher/saved-videos/save_job', {
        headers: { Origin: 'https://evil.example' },
      })
    ).status,
    403,
  );
  const metaResponse = await fetch(base + '/launcher/save-output', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      embedMetadata: true,
      job: { ...metadataJob, telaJobId: 'meta_job', status: 'completed', createdAt: Date.now() },
    }),
  });
  assert.equal(metaResponse.status, 200);
  const metaSaved = await metaResponse.json();
  assert.equal(
    (await readMetadata(new Blob([await fs.readFile(metaSaved.savedPath)]))).prompt,
    metadataJob.prompt,
  );
  assert.equal(
    (await fs.readdir(saveDirectory)).some((name) => name.endsWith('.json')),
    false,
  );
  assert.equal(
    JSON.parse(await fs.readFile(path.join(root, 'user', 'launcher.config.json'), 'utf8'))
      .saveDirectory,
    'exports',
  );
  const sse = await fetch(base + '/tela/v1/videos/job/events');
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
    await fetch(base + '/tela/v1/videos', { method: 'POST', body: big })
  ).json();
  assert.equal(forwarded.bytes, big.length);
  const range = await fetch(base + '/tela/v1/videos/job/content', {
    headers: { Range: 'bytes=0-2' },
  });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), 'bytes=0-2');
});
