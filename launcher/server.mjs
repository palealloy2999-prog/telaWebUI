import { randomBytes } from 'node:crypto';
import { uiSession } from './session.mjs';
import http from 'node:http';
import { createQueue } from './queue.mjs';
import { createUpscale } from './upscale.mjs';
import { probeAudio } from './reference-audio.mjs';
import { scheduledParams, validSeed, validWorkspaceResolution } from '../webui/src/generation.mjs';
import { advancedKeys, imageKeys, requestPreview, workspaceParams } from '../webui/src/request.mjs';
import { createLlm } from './llm.mjs';
import { readCatalogs } from './locales.mjs';
import { openBrowser } from './browser.mjs';
import net from 'node:net';
import os from 'node:os';
import { manageCache } from './cache.mjs';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { startupFailure } from './errors.mjs';
import { createCpuUsageReader, createGpuMemoryReader } from './memory.mjs';
import { generationDefaults } from './generation-defaults.mjs';
import { saveOutput } from './save-output.mjs';
import { createSavedVideos, streamSavedVideo } from './saved-videos.mjs';
import {
  initializeUserData,
  readUserJson,
  storeReference,
  referenceFile,
  saveGeneration,
} from './user-data.mjs';
import {
  atomicJson,
  commandFor,
  defaultModelRoot,
  prepareDefaultModels,
  storedConfig,
  folders,
  inside,
  listFiles,
  prepareModelView,
  presetName,
  validateConfig,
  validatePreset,
} from './core.mjs';

const imageOptions = new Set([...imageKeys, 'spark', 'sheet-megapixels']);
const jobOptions = new Set([...advancedKeys, 'spark', 'sheet-megapixels', 'guide-megapixels']);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function createLauncher(
  root = ROOT,
  { readGpuMemory = createGpuMemoryReader(), spawnEngine = spawn, development = false } = {},
) {
  const { userDir, configFile, presetsDir } = await initializeUserData(root);
  const readCpuUsage = createCpuUsageReader();
  readCpuUsage();
  const savedVideos = await createSavedVideos(userDir);
  const upscale = createUpscale(root);
  let config = validateConfig(JSON.parse(await fs.readFile(configFile, 'utf8')), root);
  const outputDirectory = (job) =>
    job?.preset?.type === 'image' ? config.imageSaveDirectory : config.saveDirectory;
  const contentPath = (job, id) =>
    '/v1/' +
    (job.preset?.type === 'image' ? 'images' : 'videos') +
    '/' +
    encodeURIComponent(id) +
    '/content';
  const webPort = config.webPort;
  const authorize = uiSession(webPort, development);
  let nativeKey;
  function managedHeaders() {
    if (!child || !nativeKey) throw new Error('管理下のtelaが起動していません');
    return { 'X-API-Key': nativeKey };
  }
  function nativeFetch(route, options = {}) {
    return fetch('http://127.0.0.1:' + activeConfig.telaPort + route, {
      ...options,
      redirect: 'error',
      headers: { ...options.headers, ...managedHeaders() },
    });
  }
  let activeConfig = structuredClone(config);
  let child = null,
    applied = null,
    startedAt = null,
    external = false,
    busy = false,
    lastError = null,
    generation = 0;
  const logs = [];
  let directVideos = 0;
  let closing = false;
  const llm = await createLlm(root, {
    modelRoot: () => storedConfig(config, root).comfyModels,
    async beforeRun(settings) {
      if (closing || busy || directVideos || queue.active())
        throw new Error('動画処理中はLLMを実行できません');
      const health = await getHealth();
      if (health?.jobs_queued || health?.jobs_in_progress || ((child || health) && !health?.ready))
        throw new Error('telaの起動・動画処理が終わるまでお待ちください');
      if (settings.device === 'CUDA' && health) await nativeRequest('/free', 'POST', {});
    },
  });
  const log = (line) => {
    logs.push(`${new Date().toISOString()} ${line}`);
    if (logs.length > 2000) logs.splice(0, logs.length - 2000);
  };
  const json = (res, status, body) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(body));
  };
  async function body(req, limit = 2 * 1024 * 1024) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > limit) throw new Error('保存するデータが本文の上限を超えています');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  function portOpen(port) {
    return new Promise((resolve) => {
      const s = net.connect({ host: '127.0.0.1', port });
      const done = (val) => {
        s.destroy();
        resolve(val);
      };
      s.setTimeout(600);
      s.on('connect', () => done(true));
      s.on('timeout', () => done(false));
      s.on('error', () => done(false));
    });
  }
  async function getHealth() {
    if (!child) return null;
    try {
      const r = await nativeFetch(`/health`, {
        signal: AbortSignal.timeout(2500),
      });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    }
  }
  async function stop(force = false) {
    if (external) throw new Error('外部起動プロセスは停止できません');
    if (!child) return;
    const health = await getHealth();
    if (!force && health && (health.jobs_queued || health.jobs_in_progress))
      throw new Error('キュー / 実行中ジョブがあります。確認して停止してください');
    const proc = child;
    if (process.platform === 'win32') {
      const killer = spawn(
        path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'taskkill.exe'),
        ['/PID', String(proc.pid), '/T'],
        {
          windowsHide: true,
        },
      );
      await once(killer, 'close');
    } else proc.kill('SIGTERM');
    const deadline = Date.now() + 3000;
    while (proc.exitCode === null && proc.signalCode === null && Date.now() < deadline)
      await sleep(100);
    if (proc.exitCode === null && proc.signalCode === null) {
      if (process.platform === 'win32') {
        const killer = spawn(
          path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'taskkill.exe'),
          ['/PID', String(proc.pid), '/T', '/F'],
          {
            windowsHide: true,
          },
        );
        await once(killer, 'close');
      } else proc.kill('SIGKILL');
      if (proc.exitCode === null && proc.signalCode === null)
        await Promise.race([once(proc, 'close'), sleep(5000)]);
    }
    if (proc.exitCode === null && proc.signalCode === null)
      throw new Error('旧telaの終了を確認できません。再起動を中止');
    if (child === proc) {
      child = null;
      nativeKey = undefined;
    }
    applied = null;
  }
  async function restart(raw, force = false, upscaleSpec) {
    if (llm.status().busy) throw new Error('LLM処理中です');
    if (busy) throw new Error('起動操作中です');
    busy = true;
    lastError = null;
    try {
      const p = validatePreset(raw);
      const command = await commandFor(config, root, p, upscaleSpec);
      await fs.access(command.executable);
      await llm.stop();
      if (!child || config.telaPort !== activeConfig.telaPort) {
        const occupied = await portOpen(config.telaPort);
        if (!child) external = occupied;
        if (occupied) {
          if (!child) activeConfig = structuredClone(config);
          throw new Error('telaポートは外部プロセスが使用中です');
        }
      }
      await stop(force);
      await prepareModelView(config, root);
      activeConfig = structuredClone(config);
      const key = randomBytes(32).toString('hex');
      const proc = spawnEngine(command.executable, command.argv, {
        cwd: root,
        shell: false,
        windowsHide: true,
        env: {
          ...process.env,
          ...command.env,
          TELA_API_KEY: key,
          PATH: `${path.join(root, 'runtime', 'tools')}${path.delimiter}${path.dirname(command.executable)}${path.delimiter}${process.env.PATH || ''}`,
        },
      });
      nativeKey = key;
      child = proc;
      applied = { ...command, preset: p };
      startedAt = Date.now();
      generation++;
      const startupOutput = [];
      let exitCode = null;
      const capture = (line) => {
        line = line.replaceAll(key, '[redacted]');
        log(line);
        startupOutput.push(line);
        if (startupOutput.length > 30) startupOutput.shift();
      };
      for (const stream of [proc.stdout, proc.stderr]) {
        let pending = '';
        stream.setEncoding('utf8');
        stream.on('data', (chunk) => {
          pending += chunk;
          const lines = pending.split(/\r?\n/);
          pending = lines.pop();
          lines.forEach(capture);
          if (pending.length > 16000) {
            capture(pending);
            pending = '';
          }
        });
        stream.on('end', () => {
          if (pending) capture(pending);
        });
      }
      proc.on('error', (e) => {
        lastError = e.message;
        log(e.message);
        if (child === proc) {
          nativeKey = undefined;
          child = null;
          applied = null;
        }
      });
      proc.on('exit', (code, signal) => {
        exitCode = code;
        log(`tela終了 code=${code} signal=${signal}`);
        if (child === proc) {
          child = null;
          nativeKey = undefined;
        }
      });
      const end = Date.now() + config.readyTimeoutMs;
      while (Date.now() < end) {
        if (child !== proc) throw new Error(lastError || startupFailure(startupOutput, exitCode));
        try {
          const r = await nativeFetch(`/readyz`, {
            signal: AbortSignal.timeout(2000),
          });
          if (r.ok) return status();
        } catch {
          /* loading */
        }
        await sleep(500);
      }
      await stop(true);
      throw new Error('tela準備完了待ちがタイムアウトしました');
    } catch (e) {
      lastError = e.message;
      log(e.message);
      throw e;
    } finally {
      busy = false;
    }
  }
  function status() {
    const ramTotalBytes = os.totalmem();
    const ramUsedBytes = Math.max(0, ramTotalBytes - os.freemem());
    return {
      running: !!child,
      pid: child?.pid ?? null,
      presetName: applied?.preset.name ?? null,
      preset: applied?.preset ?? null,
      argv: applied?.argv ?? [],
      startedAt,
      external,
      busy,
      lastError,
      generation,
      activeConfig,
      launcherRestartRequired: config.webPort !== webPort,
      memory: { ramUsedBytes, ramTotalBytes, cpuUsage: readCpuUsage() },
      llm: llm.status(),
    };
  }
  async function presets() {
    const files = await fs.readdir(presetsDir);
    return Promise.all(
      files
        .filter((f) => /^[\w-]+\.json$/.test(f))
        .map(async (f) =>
          validatePreset(JSON.parse(await fs.readFile(path.join(presetsDir, f), 'utf8')), {
            stored: true,
          }),
        ),
    );
  }
  function proxy(req, res, url) {
    const headers = managedHeaders();
    for (const key of [
      'content-type',
      'content-length',
      'range',
      'if-range',
      'accept',
      'last-event-id',
    ])
      if (req.headers[key] !== undefined) headers[key] = req.headers[key];
    const upstream = http.request(
      {
        host: '127.0.0.1',
        port: activeConfig.telaPort,
        path: url.pathname.slice(5) + url.search,
        method: req.method,
        headers,
      },
      (reply) => {
        const safe = {};
        for (const name of [
          'content-type',
          'content-length',
          'content-range',
          'accept-ranges',
          'cache-control',
          'etag',
          'last-modified',
          'content-disposition',
        ])
          if (reply.headers[name] !== undefined) safe[name] = reply.headers[name];
        res.writeHead(reply.statusCode, {
          ...safe,
          'Cross-Origin-Resource-Policy': 'same-origin',
          'X-Content-Type-Options': 'nosniff',
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders();
        reply.pipe(res);
        reply.on('error', () => res.destroy());
      },
    );
    upstream.setTimeout(0);
    upstream.on('error', (e) => {
      if (!res.headersSent)
        json(res, 503, { error: { message: `telaに接続できません: ${e.message}` } });
      else res.destroy();
    });
    req.on('aborted', () => upstream.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  }
  async function nativeRequest(route, method = 'GET', data) {
    const response = await nativeFetch(route, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(30000),
    });
    const value = await response.json();
    if (!response.ok)
      throw new Error(value.error?.message || value.error || 'telaへの通信に失敗しました');
    return value;
  }
  const browserSaves = new Map();
  let historyWrites = Promise.resolve();
  const mergeHistory = (records) => {
    const merged = new Map(records.map((record) => [record.localId, record]));
    for (const record of queue.list()) merged.set(record.localId, record);
    return [...merged.values()].sort((a, b) => b.createdAt - a.createdAt);
  };
  const writeHistory = (records) => {
    historyWrites = historyWrites
      .catch(() => {})
      .then(async () => {
        const previous = await readUserJson(userDir, 'history.json');
        const managed = (previous || []).filter((r) => r.managed);
        const input =
          records && previous !== null
            ? [...records.filter((r) => !r.managed), ...managed]
            : (records ?? previous ?? []);
        const next = mergeHistory(input);
        if (JSON.stringify(previous) !== JSON.stringify(next))
          await atomicJson(path.join(userDir, 'history.json'), next);
      });
    return historyWrites;
  };
  const queue = createQueue({
    onChange: () => {
      void writeHistory().catch((error) => log(error.message));
    },
    async prepare(preset, upscaleSpec) {
      while (busy) await sleep(100);
      await llm.stop();
      const command = await commandFor(config, root, preset, upscaleSpec);
      const same =
        child &&
        JSON.stringify(command) ===
          JSON.stringify({
            executable: applied?.executable,
            argv: applied?.argv,
            env: applied?.env,
          }) &&
        config.comfyModels === activeConfig.comfyModels &&
        JSON.stringify(config.folderSources) === JSON.stringify(activeConfig.folderSources);
      if (!same) await restart(preset, false, upscaleSpec);
      return { serverGeneration: generation, version: (await getHealth())?.version };
    },
    async submit(payload, signal) {
      if (!signal) return nativeRequest('/v1/videos', 'POST', payload);
      const start = Date.now();
      const { refs = [], ...data } = payload;
      const edit = refs.length > 0;
      if (edit) data.image = refs;
      const response = await nativeFetch('/v1/images/' + (edit ? 'edits' : 'generations'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal,
      });
      const value = await response.json();
      if (!response.ok)
        throw new Error(value.error?.message || value.error || 'Image generation failed');
      // Never fetch an absolute URL supplied by a renderer.
      const id = /^\/v1\/images\/(img_[\w-]+)\/content$/.exec(
        new URL(value.data[0].url, 'http://localhost').pathname,
      )?.[1];
      if (!id) throw new Error('Invalid image result');
      return {
        id,
        status: 'completed',
        progress: 100,
        elapsed_s: (Date.now() - start) / 1000,
        size: value.size,
        frames: 1,
      };
    },
    video: (id) => nativeRequest(`/v1/videos/${encodeURIComponent(id)}`),
    cancel: (id) => nativeRequest(`/v1/videos/${encodeURIComponent(id)}`, 'DELETE'),
    recover: () => stop(true),
    async finish(job, options) {
      if (!options.autoSave) return;
      if (options.saveDirectory) {
        const saved = await saveOutput(
          options.saveDirectory,
          job,
          (id) =>
            nativeFetch(contentPath(job, id), {
              signal: AbortSignal.timeout(60000),
            }),
          options.embedMetadata,
          root,
        );
        await savedVideos.register(job.localId, saved.savedPath);
        job.savedPath = saved.savedPath;
      } else {
        // Give the connected browser time to save to its File System Access handle.
        job.browserSavePending = true;
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            browserSaves.delete(job.localId);
            job.saveError = 'ブラウザでの自動保存を確認できませんでした';
            resolve();
          }, 60000);
          browserSaves.set(job.localId, (savedPath, error) => {
            clearTimeout(timer);
            browserSaves.delete(job.localId);
            if (savedPath) job.savedPath = savedPath;
            if (error) job.saveError = error;
            resolve();
          });
        });
        job.browserSavePending = false;
      }
    },
  });
  // A launcher restart cannot resume the previous process's in-memory FIFO.
  const oldHistory = await readUserJson(userDir, 'history.json');
  if (
    oldHistory?.some(
      (r) =>
        r.managed && (r.finishing || ['queued', 'submitting', 'in_progress'].includes(r.status)),
    )
  ) {
    for (const r of oldHistory) {
      if (!r.managed) continue;
      if (['queued', 'submitting', 'in_progress'].includes(r.status))
        Object.assign(r, {
          status: 'failed',
          error: 'WebUIの終了によりジョブが中断されました',
          completedAt: Date.now(),
        });
      if (r.finishing)
        Object.assign(r, {
          finishing: false,
          browserSavePending: false,
          saveError: 'WebUIの終了により保存が中断されました',
        });
    }
    await atomicJson(path.join(userDir, 'history.json'), oldHistory);
  }
  if (!(await portOpen(config.telaPort)))
    await manageCache(userDir, 'startup').catch((error) => log(error.message));
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://127.0.0.1:${webPort}`),
        route = url.pathname,
        method = req.method;
      const access = authorize(req, route);
      if (!access) return json(res, 403, { error: 'WebUI session or origin rejected' });
      if (access !== true) return json(res, 200, access);
      if (route === '/launcher/upscale' && method === 'GET')
        return json(res, 200, await upscale.settings());
      if (route === '/launcher/upscale' && method === 'PUT')
        return json(res, 200, await upscale.settings(await body(req)));
      if (route === '/launcher/cache' && method === 'GET')
        return json(res, 200, await manageCache(userDir));
      if (route === '/launcher/cache' && method === 'DELETE') {
        const { scope } = await body(req, 1024);
        if (!['tmp', 'prompts', 'weights', 'all'].includes(scope))
          return json(res, 400, { error: 'Invalid cache scope' });
        if (closing || child || busy || directVideos || queue.active())
          return json(res, 409, { error: 'Stop tela and finish queued jobs first.' });
        busy = true;
        try {
          if (
            (await portOpen(activeConfig.telaPort)) ||
            (config.telaPort !== activeConfig.telaPort && (await portOpen(config.telaPort)))
          )
            return json(res, 409, { error: 'Stop tela first.' });
          return json(res, 200, await manageCache(userDir, scope));
        } finally {
          busy = false;
        }
      }
      if (route === '/launcher/llm' && method === 'GET') return json(res, 200, llm.config());
      if (route === '/launcher/llm' && method === 'PUT')
        return json(res, 200, await llm.save(await body(req)));
      if (route === '/launcher/llm/models' && method === 'POST')
        return json(res, 200, await llm.list((await body(req)).roots));
      if (route === '/launcher/llm/preview' && method === 'POST')
        return json(res, 200, { prompt: await llm.preview(await body(req)) });
      if (route === '/launcher/llm/run' && method === 'POST') {
        const { input, context } = await body(req);
        return json(res, 200, await llm.run(input, context));
      }
      if (route === '/launcher/llm/stop' && method === 'POST') {
        await llm.stop();
        return json(res, 200, llm.status());
      }
      if (route.startsWith('/tela/')) {
        if (!child && !busy) return json(res, 503, { error: '管理下のtelaが起動していません' });
        if (method === 'POST' && llm.status().busy) throw new Error('LLM処理中です');
        if (busy && method === 'POST' && route === '/tela/v1/videos')
          return json(res, 409, {
            error: { message: 'tela起動操作中です。準備完了後に送信してください' },
          });
        if (method === 'POST' && route !== '/tela/free') {
          directVideos++;
          res.once('close', () => {
            directVideos--;
          });
          await llm.stop();
        }
        return proxy(req, res, url);
      }
      if (route === '/launcher/jobs' && method === 'GET')
        return json(
          res,
          200,
          queue.list().map((job) => ({
            ...job,
            temporaryAvailable: !!child && job.serverGeneration === generation,
          })),
        );
      if (route === '/launcher/jobs' && method === 'POST') {
        const b = await body(req, 256 * 1024 * 1024);
        if (
          !b.record ||
          typeof b.record.localId !== 'string' ||
          !/^[a-zA-Z0-9-]{1,80}$/.test(b.record.localId)
        )
          throw new Error('ジョブIDが不正です');
        const preset = validatePreset(b.preset);
        if (preset.type === 'image') {
          if (
            b.record.params?.mode !== 'Image' ||
            b.record.params.upscale ||
            b.payload?.image !== undefined ||
            b.record.params.frames !== 1 ||
            !Array.isArray(b.payload?.refs) ||
            b.payload.refs.some(
              (v) => typeof v !== 'string' || !/^data:image\/(png|jpeg|webp|bmp);base64,/i.test(v),
            )
          )
            throw new Error('Invalid image request');
          b.record.params = workspaceParams(b.record.params, true);
          b.payload.response_format = 'url';
          b.payload.output_format = 'png';
          delete b.payload.audio;
          delete b.payload.frames;
        } else if (b.record.params?.mode === 'Image') throw new Error('Image preset required');
        if (!b.payload || typeof b.payload.prompt !== 'string')
          throw new Error('生成リクエストが不正です');
        validSeed(b.payload.seed);
        if (b.payload.seed !== b.record.params?.seed)
          throw new Error('送信Seedと履歴のSeedが一致しません');
        if (
          !b.record.params ||
          !validWorkspaceResolution(b.record.params, preset.type === 'image') ||
          b.payload.size !== b.record.params.size
        )
          throw new Error('生成設定と送信する解像度が一致しません');
        const options = b.payload.options ?? [];
        if (
          !Array.isArray(options) ||
          options.some((v) => typeof v !== 'string' || /^(?:--)?(?:seed|steps)=/i.test(v))
        )
          throw new Error('Seedとstepsは生成設定で指定してください');
        if (
          options.some(
            (value) =>
              !value.includes('=') ||
              !(preset.type === 'image' ? imageOptions : jobOptions).has(value.split('=', 1)[0]),
          )
        )
          throw new Error('生成リクエストに未対応のオプションが含まれています');
        const explicit = options.findLast((v) => v.startsWith('knots='));
        const params = scheduledParams(
          {
            ...b.record.params,
            advanced: {
              ...b.record.params.advanced,
              ...(explicit ? { knots: explicit.slice(6) } : {}),
            },
          },
          preset,
        );
        if (params.advanced.knots?.trim()) {
          delete b.payload.steps;
          b.payload.options = [
            ...options.filter((v) => !v.startsWith('knots=')),
            'knots=' + params.advanced.knots,
          ];
        } else if (b.payload.steps !== undefined) params.steps = b.payload.steps;
        // Resolve auto quant against the checkpoint actually requested by this job.
        if (b.payload.model) preset.checkpoint = b.payload.model;
        const upscaleSpec = await upscale.resolve(params.upscale);
        if (upscaleSpec && options.some((v) => /^(-+)?upscaler=/i.test(v)))
          throw new Error('Duplicate upscaler settings');
        await commandFor(config, root, preset, upscaleSpec);
        if (llm.status().busy) throw new Error('LLM処理中です');
        const record = {
          ...b.record,
          prompt: b.payload.prompt,
          params,
          requestParameters: requestPreview({ ...b.payload, refs: b.payload.refs || [] }),
          managed: true,
          preset: validatePreset(b.preset),
          presetName: preset.name,
          progress: 0,
          elapsedS: 0,
          telaJobId: undefined,
          result: undefined,
          savedPath: undefined,
          error: undefined,
          finishing: false,
          browserSavePending: false,
          saveError: undefined,
          embedMetadata: b.embedMetadata === true,
        };
        return json(
          res,
          200,
          queue.add(record, preset, b.payload, {
            upscaleSpec,
            autoSave: b.autoSave === true,
            embedMetadata: b.embedMetadata === true,
            saveDirectory: outputDirectory(record),
          }),
        );
      }
      if (/^\/launcher\/jobs\/[^/]+\/saved$/.test(route) && method === 'POST') {
        const id = route.split('/')[3];
        const value = await body(req);
        const pending = browserSaves.get(id);
        if (pending) pending(value.savedPath, value.error);
        else if (typeof value.savedPath === 'string' && value.savedPath)
          queue.saved(id, value.savedPath);
        return json(res, 200, { ok: true });
      }
      if (/^\/launcher\/jobs\/[^/]+$/.test(route) && method === 'DELETE') {
        queue.cancel(decodeURIComponent(route.split('/')[3]));
        return json(res, 200, { ok: true });
      }
      if (route === '/launcher/status' && method === 'GET') {
        if (!child && !busy) external = await portOpen(activeConfig.telaPort);
        const snapshot = status();
        snapshot.memory.gpu = await readGpuMemory();
        return json(res, 200, snapshot);
      }
      if (route === '/launcher/logs' && method === 'GET')
        return json(res, 200, {
          lines: logs.slice(
            -Math.min(2000, Math.max(1, Number(url.searchParams.get('tail')) || 200)),
          ),
        });
      if (route === '/launcher/defaults' && method === 'GET')
        return json(
          res,
          200,
          await generationDefaults(
            activeConfig,
            root,
            external ? null : applied?.preset,
            url.searchParams.get('model') || '',
          ),
        );
      if (route === '/launcher/presets' && method === 'GET') return json(res, 200, await presets());
      if (/^\/launcher\/presets\//.test(route)) {
        const name = presetName(decodeURIComponent(route.slice('/launcher/presets/'.length)));
        const file = path.join(presetsDir, `${name}.json`);
        if (method === 'PUT') {
          const p = validatePreset(await body(req));
          if (p.name !== name) throw new Error('プリセット名が一致しません');
          await atomicJson(file, p);
          return json(res, 200, p);
        }
        if (method === 'DELETE') {
          if (name === config.defaultPreset || name === applied?.preset.name)
            throw new Error('既定 / 適用中のプリセットは削除できません');
          await fs.unlink(file);
          return json(res, 200, { ok: true });
        }
      }
      if (route === '/launcher/config') {
        if (method === 'GET') return json(res, 200, storedConfig(config, root));
        if (method === 'PUT') {
          if (busy) throw new Error('起動操作中');
          const incoming = await body(req);
          if (Object.hasOwn(incoming, 'telaPath') && incoming.telaPath !== config.telaPath)
            throw new Error('telaPath は user/launcher.config.json でのみ変更できます');
          const next = validateConfig({ ...incoming, telaPath: config.telaPath }, root);
          if (next.comfyModels === path.resolve(root, defaultModelRoot))
            await prepareDefaultModels(root);
          if (!(await fs.stat(next.comfyModels)).isDirectory())
            throw new Error('モデルルートにフォルダを指定してください');
          const stored = storedConfig(next, root);
          await atomicJson(configFile, stored);
          config = next;
          return json(res, 200, stored);
        }
      }
      if (route === '/launcher/preview' && method === 'POST')
        return json(res, 200, await commandFor(config, root, await body(req)));
      if (route === '/launcher/user-state' && method === 'GET') {
        const [generation, history, preferences, imageGeneration] = await Promise.all(
          ['generation.json', 'history.json', 'preferences.json', 'image-generation.json'].map(
            (name) => readUserJson(userDir, name),
          ),
        );
        return json(res, 200, {
          generation,
          ...(imageGeneration ? { imageGeneration } : {}),
          history: history === null && !queue.list().length ? null : mergeHistory(history || []),
          preferences,
          ...(url.searchParams.get('locales') === '1' ? { locales: await readCatalogs(root) } : {}),
        });
      }
      if (route.startsWith('/launcher/saved-videos/') && ['GET', 'HEAD'].includes(method)) {
        const file = await savedVideos.resolve(
          decodeURIComponent(route.slice('/launcher/saved-videos/'.length)),
          { saveDirectory: outputDirectory(), base: root },
        );
        if (!file) return json(res, 404, { error: '保存済み動画が見つかりません' });
        await streamSavedVideo(req, res, file);
        return;
      }
      if (route === '/launcher/probe-audio' && method === 'POST') {
        const bytes = Number(req.headers['content-length']);
        if (!(bytes > 0 && bytes <= 256 * 1024 * 1024))
          throw new Error('音声判定は256MiB以内の動画に対応しています');
        return json(res, 200, { hasAudio: await probeAudio(root, req) });
      }
      if (route === '/launcher/references' && method === 'POST')
        return json(res, 200, await storeReference(userDir, req));
      if (route.startsWith('/launcher/references/') && method === 'GET') {
        const file = await referenceFile(userDir, route.slice('/launcher/references/'.length));
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "sandbox; default-src 'none'",
          'Content-Length': (await fs.stat(file)).size,
        });
        createReadStream(file)
          .on('error', () => res.destroy())
          .pipe(res);
        return;
      }
      if (route === '/launcher/generation' && method === 'PUT')
        return json(res, 200, await saveGeneration(userDir, await body(req)));
      if (route === '/launcher/history' && method === 'PUT') {
        const value = await body(req, 16 * 1024 * 1024);
        if (!Array.isArray(value)) throw new Error('履歴の形式が不正です');
        await writeHistory(value);
        return json(res, 200, { ok: true });
      }
      if (route === '/launcher/preferences' && method === 'PUT') {
        const value = await body(req);
        if (
          typeof value?.autoSave !== 'boolean' &&
          !(value?.language && value.autoSave === undefined)
        )
          throw new Error('設定の形式が不正です');
        if (
          value.language !== undefined &&
          value.language !== 'ja' &&
          !(await readCatalogs(root)).some(({ locale }) => locale === value.language)
        )
          throw new Error('Invalid display language');
        if (value.embedMetadata !== undefined && typeof value.embedMetadata !== 'boolean')
          throw new Error('META設定の形式が不正です');
        const previous = await readUserJson(userDir, 'preferences.json');
        await atomicJson(path.join(userDir, 'preferences.json'), {
          autoSave: value.autoSave ?? previous?.autoSave ?? true,
          embedMetadata: value.embedMetadata ?? previous?.embedMetadata ?? true,
          language: value.language ?? previous?.language ?? 'ja',
        });
        return json(res, 200, { ok: true });
      }
      if (route === '/launcher/save-output' && method === 'POST') {
        const { job, embedMetadata } = await body(req);
        const saved = await saveOutput(
          outputDirectory(job),
          job,
          (id) =>
            nativeFetch(contentPath(job, id), {
              signal: AbortSignal.timeout(60000),
            }),
          embedMetadata === true,
          root,
        );
        await savedVideos.register(job.localId || job.telaJobId, saved.savedPath);
        queue.saved(job.localId, saved.savedPath);
        return json(res, 200, saved);
      }
      if (route === '/launcher/restart' && method === 'POST') {
        const b = await body(req);
        if (queue.active()) throw new Error('ジョブを実行中です');
        return json(
          res,
          200,
          await restart(b.preset, b.force === true, await upscale.resolve(b.upscale)),
        );
      }
      if (route === '/launcher/stop' && method === 'POST') {
        const b = await body(req);
        if (busy || queue.active() || llm.status().busy)
          throw new Error('ジョブまたは起動操作中です');
        busy = true;
        try {
          await stop(b.force === true);
          return json(res, 200, status());
        } finally {
          busy = false;
        }
      }
      if (route === '/launcher/files' && method === 'GET')
        return json(res, 200, await listFiles(config, root, url.searchParams.get('dir')));
      if (route === '/launcher/validate-path' && method === 'POST') {
        const b = await body(req),
          target = path.resolve(root, b.path);
        try {
          const st = await fs.stat(target);
          const children = st.isDirectory() ? await fs.readdir(target) : [];
          return json(res, 200, {
            exists: true,
            type: st.isDirectory() ? 'directory' : 'file',
            path: target,
            folders: children.filter(
              (s) =>
                folders.includes(s) ||
                Object.values(config.folderSources).some((v) => v.split(/[\\/]/)[0] === s),
            ),
          });
        } catch {
          return json(res, 200, { exists: false, path: target });
        }
      }
      if (route === '/launcher/browse' && method === 'GET') {
        const target = path.resolve(root, url.searchParams.get('path') || config.comfyModels);
        const entries = await fs.readdir(target, { withFileTypes: true });
        const dirs = entries
          .filter((e) => e.isDirectory())
          .map((e) => e.name)
          .sort();
        return json(res, 200, {
          path: target,
          parent: path.dirname(target),
          directories: dirs,
          folders: dirs.filter((s) => folders.includes(s)),
        });
      }
      if (route.startsWith('/launcher/')) return json(res, 404, { error: 'APIがありません' });
      if (!['GET', 'HEAD'].includes(method)) return json(res, 405, { error: 'Methodを拒否' });
      const dist = path.join(root, 'dist');
      const target = path.resolve(dist, `.${decodeURIComponent(route)}`);
      if (!inside(dist, target)) return json(res, 403, { error: 'パスを拒否' });
      let file = target;
      try {
        if (!(await fs.stat(file)).isFile()) file = path.join(dist, 'index.html');
      } catch {
        file = path.join(dist, 'index.html');
      }
      if (!inside(await fs.realpath(dist), await fs.realpath(file)))
        return json(res, 403, { error: 'パスを拒否' });
      const types = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.ico': 'image/x-icon',
      };
      res.writeHead(200, {
        'Content-Type': types[path.extname(file)] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
        'Cache-Control': 'no-cache',
      });
      if (method === 'HEAD') res.end();
      else
        createReadStream(file)
          .on('error', () => res.destroy())
          .pipe(res);
    } catch (e) {
      if (!res.headersSent) json(res, 400, { error: e.message, logs: logs.slice(-20) });
      else res.destroy();
    }
  });
  server.requestTimeout = 0;
  return {
    server,
    restart,
    stop,
    presets,
    status,
    port: webPort,
    async close() {
      closing = true;
      await llm.stop();
      for (const done of browserSaves.values()) done(undefined, 'WebUIを終了しました');
      await queue.close();
      await historyWrites.catch(() => {});
      if (child) await stop(true);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const launcher = await createLauncher(ROOT, { development: process.argv.includes('--dev') });
  launcher.server.listen(launcher.port, '127.0.0.1');
  await once(launcher.server, 'listening');
  console.log(`tela WebUI: http://127.0.0.1:${launcher.port}`);
  if (process.argv.includes('--open-browser')) {
    void openBrowser(launcher.port).catch((error) => console.error(error.message));
  }
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await launcher.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
