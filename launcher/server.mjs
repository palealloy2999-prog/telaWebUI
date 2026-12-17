import { isDeepStrictEqual } from 'node:util';
import { randomBytes } from 'node:crypto';
import { uiSession } from './session.mjs';
import http from 'node:http';
import { createHistory } from './history.mjs';
import { createQueue } from './queue.mjs';
import { createEngineLock } from './engine-lock.mjs';
import { directoryEntries } from './scan.mjs';
import { clearUnusedReferences } from './reference-cleanup.mjs';
import { InputError } from '../shared/input-error.mjs';
import { createUpscale } from './upscale.mjs';
import { userRoutes } from './user-routes.mjs';
import { validateJob } from './jobs.mjs';
import { recordKind } from '../shared/workspace.mjs';
import { submitNative } from './native-submit.mjs';
import { referenceBody } from './reference-body.mjs';
import { createLlm } from './llm.mjs';
import { installShutdown } from './shutdown.mjs';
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
import { createSavedArtifacts } from './saved-videos.mjs';
import { initializeUserData, readPresetFile, restoreBundledPresets } from './user-data.mjs';
import {
  atomicJson,
  commandFor,
  createModelCatalog,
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

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function createLauncher(
  root = ROOT,
  { readGpuMemory = createGpuMemoryReader(), spawnEngine = spawn, development = false } = {},
) {
  const logs = [];
  const log = (line) => {
    logs.push(`${new Date().toISOString()} ${line}`);
    if (logs.length > 2000) logs.splice(0, logs.length - 2000);
  };

  const {
    userDir,
    configFile,
    presetsDir,
    config: stored,
  } = await initializeUserData(root, { log, checkConfig: validateConfig });
  const readCpuUsage = createCpuUsageReader();
  readCpuUsage();
  const savedArtifacts = await createSavedArtifacts(userDir, log);
  const catalog = createModelCatalog();
  const upscale = createUpscale(root, log, catalog);
  let config = validateConfig(stored, root);
  const outputDirectory = (job) =>
    recordKind(job) === 'image' ? config.imageSaveDirectory : config.saveDirectory;
  const contentPath = (job, id) =>
    '/v1/' +
    (recordKind(job) === 'image' ? 'images' : 'videos') +
    '/' +
    encodeURIComponent(id) +
    '/content';
  const webPort = config.webPort;
  const authorize = uiSession(webPort, development);
  let nativeKey;
  function managedHeaders() {
    if (!child || !nativeKey) throw new InputError('管理下のtelaが起動していません');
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
    lastError = null,
    generation = 0;
  let updatingModels = false;
  const sameLibrary = (a, b) =>
    a.comfyModels === b.comfyModels && isDeepStrictEqual(a.folderSources, b.folderSources);
  let directRequests = 0;
  let closing = false;
  const engine = createEngineLock();
  const llm = await createLlm(root, {
    log,
    modelRoot: () => storedConfig(config, root).comfyModels,
    async beforeRun(settings) {
      if (closing || engine.busy || directRequests || queue.active())
        throw new InputError('動画処理中はLLMを実行できません');
      const health = await getHealth();
      if (health?.jobs_queued || health?.jobs_in_progress || ((child || health) && !health?.ready))
        throw new InputError('telaの起動・動画処理が終わるまでお待ちください');
      if (settings.device === 'CUDA' && health) await nativeRequest('/free', 'POST', {});
    },
  });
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
      if (bytes > limit) throw new InputError('保存するデータが本文の上限を超えています');
      chunks.push(chunk);
    }
    let value;
    try {
      value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new InputError('JSONの形式が不正です');
    }
    if (!value || typeof value !== 'object') throw new InputError('JSONの形式が不正です');
    return value;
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
  async function stopOwned(force = false) {
    if (external) throw new InputError('外部起動プロセスは停止できません');
    if (!child) return;
    const proc = child;
    const health = force ? null : await getHealth();
    if (child !== proc) return;
    if (!force && health && (health.jobs_queued || health.jobs_in_progress))
      throw new InputError('キュー / 実行中ジョブがあります。確認して停止してください');
    if (closing) {
      // Use the owned handle immediately, even if taskkill cannot be started.
      proc.kill('SIGKILL');
    } else if (process.platform === 'win32') {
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
  async function manual(operation) {
    if (closing) throw new InputError('WebUIを終了中です');
    if (llm.status().busy) throw new InputError('LLM処理中です');
    if (queue.active() || engine.busy) throw new InputError('ジョブまたは起動操作中です');
    return engine.run(operation);
  }
  async function cleanupAfterStop() {
    if (
      child ||
      (await portOpen(activeConfig.telaPort)) ||
      (config.telaPort !== activeConfig.telaPort && (await portOpen(config.telaPort)))
    )
      return;
    await manageCache(userDir, 'shutdown').catch((error) => log(error.message));
  }
  function stop(force = false) {
    return manual(async () => {
      await stopOwned(force);
      await cleanupAfterStop();
    });
  }
  function restart(raw, force = false, upscaleSpec) {
    return manual(() => restartLocked(raw, force, upscaleSpec));
  }
  async function restartLocked(raw, force, upscaleSpec, preparedCommand) {
    if (closing) throw new InputError('WebUIを終了中です');
    lastError = null;
    try {
      const p = validatePreset(raw);
      const command = preparedCommand ?? (await commandFor(config, root, p, upscaleSpec, catalog));
      await fs.access(command.executable);
      if (!preparedCommand) await llm.stop();
      if (!child || config.telaPort !== activeConfig.telaPort) {
        const occupied = await portOpen(config.telaPort);
        if (!child) external = occupied;
        if (occupied) {
          if (!child) activeConfig = structuredClone(config);
          throw new InputError('telaポートは外部プロセスが使用中です');
        }
      }
      await stopOwned(force);
      await prepareModelView(config, root);
      if (closing) throw new InputError('WebUIを終了中です');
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
      await stopOwned(true);
      throw new Error('tela準備完了待ちがタイムアウトしました');
    } catch (e) {
      lastError = e.message;
      log(e.message);
      throw e;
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
      busy: engine.busy,
      lastError,
      generation,
      activeConfig,
      launcherRestartRequired: config.webPort !== webPort,
      memory: { ramUsedBytes, ramTotalBytes, cpuUsage: readCpuUsage() },
      llm: llm.status(),
    };
  }
  // Concurrent list requests must not observe the gap between quarantine and template restore.
  let listing;
  function presets() {
    return (listing ??= listPresets().finally(() => {
      listing = undefined;
    }));
  }
  async function listPresets() {
    const files = (await fs.readdir(presetsDir)).filter((f) => /^[\w-]+\.json$/.test(f));
    const entries = await Promise.all(
      files.map(async (name) => {
        try {
          return await readPresetFile(root, presetsDir, name, log);
        } catch (error) {
          log('プリセットを読み込めません: ' + name + ' (' + (error.code ?? 'read error') + ')');
          return null;
        }
      }),
    );
    return entries.filter(Boolean);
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
        json(res, 503, {
          error: { message: `telaに接続できません: ${e.message}` },
        });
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
  const queue = createQueue({
    onChange: () => {
      void history.write().catch((error) => log(error.message));
    },
    prepare: (preset, upscaleSpec) =>
      engine.run(async () => {
        if (closing) throw new InputError('WebUIを終了中です');
        await llm.stop();
        const command = await commandFor(config, root, preset, upscaleSpec, catalog);
        const same =
          child &&
          JSON.stringify(command) ===
            JSON.stringify({
              executable: applied?.executable,
              argv: applied?.argv,
              env: applied?.env,
            }) &&
          sameLibrary(config, activeConfig);
        if (!same) await restartLocked(preset, false, upscaleSpec, command);
        return {
          serverGeneration: generation,
          version: (await getHealth())?.version,
        };
      }),
    submit: (payload, signal, kind) =>
      submitNative({ nativeRequest, nativeFetch, userDir }, payload, signal, kind),
    video: (id) => nativeRequest(`/v1/videos/${encodeURIComponent(id)}`),
    cancel: (id) => nativeRequest(`/v1/videos/${encodeURIComponent(id)}`, 'DELETE'),
    recover: () => engine.run(() => stopOwned(true)),
    async finish(job, options, publish) {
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
        await savedArtifacts.register(job.localId, saved.savedPath);
        job.savedPath = saved.savedPath;
      } else {
        // Give the connected browser time to save to its File System Access handle.
        job.browserSavePending = true;
        publish();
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
  const history = await createHistory(userDir, queue, savedArtifacts, log);
  if (!(await portOpen(config.telaPort)))
    await manageCache(userDir, 'startup').catch((error) => log(error.message));
  const handleUserRoute = userRoutes({
    log,
    root,
    userDir,
    history,
    savedVideos: savedArtifacts,
    queue,
    nativeFetch,
    contentPath,
    outputDirectory,
    body,
    json,
  });
  let referenceUsers = 0;
  let cleaning = false;
  const server = http.createServer(async (req, res) => {
    let usingReferences = false;
    try {
      const url = new URL(req.url, `http://127.0.0.1:${webPort}`),
        route = url.pathname,
        method = req.method;
      const access = authorize(req, route);
      if (!access) return json(res, 403, { error: 'WebUI session or origin rejected' });
      if (access !== true) return json(res, 200, access);
      if (
        route === '/launcher/references' ||
        route.startsWith('/launcher/references/') ||
        (method !== 'GET' &&
          [
            '/launcher/jobs',
            '/launcher/generation',
            '/launcher/history',
            '/launcher/history-limits',
          ].includes(route))
      ) {
        if (cleaning) return json(res, 409, { error: '参照ファイルを整理中です' });
        referenceUsers++;
        usingReferences = true;
      }
      if (route === '/launcher/upscale' && method === 'GET')
        return json(res, 200, await upscale.settings());
      if (route === '/launcher/upscale' && method === 'PUT')
        return json(res, 200, await upscale.settings(await body(req)));
      if (route === '/launcher/cache' && method === 'GET')
        return json(res, 200, await manageCache(userDir));
      if (route === '/launcher/cache' && method === 'DELETE') {
        const { scope } = await body(req, 1024);
        if (!['tmp', 'prompts', 'weights', 'all', 'references'].includes(scope))
          return json(res, 400, { error: 'Invalid cache scope' });
        if (closing || child || engine.busy || directRequests || queue.active())
          return json(res, 409, {
            error: 'Stop tela and finish queued jobs first.',
          });
        if (scope === 'references' && referenceUsers)
          return json(res, 409, { error: '参照ファイルを使用中です' });
        return await engine.run(async () => {
          cleaning = scope === 'references';
          try {
            if (
              (await portOpen(activeConfig.telaPort)) ||
              (config.telaPort !== activeConfig.telaPort && (await portOpen(config.telaPort)))
            )
              return json(res, 409, { error: 'Stop tela first.' });
            if (cleaning) {
              await history.flush();
              return json(res, 200, await clearUnusedReferences(userDir, history.list() ?? []));
            }
            return json(res, 200, await manageCache(userDir, scope));
          } finally {
            cleaning = false;
          }
        });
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
        if (!child && !engine.busy)
          return json(res, 503, { error: '管理下のtelaが起動していません' });
        if (method === 'POST' && llm.status().busy) throw new InputError('LLM処理中です');
        if (engine.busy && method === 'POST' && route === '/tela/v1/videos')
          return json(res, 409, {
            error: {
              message: 'tela起動操作中です。準備完了後に送信してください',
            },
          });
        if (method === 'POST' && route !== '/tela/free') {
          directRequests++;
          res.once('close', () => {
            directRequests--;
          });
          await llm.stop();
        }
        return proxy(req, res, url);
      }
      if (route === '/launcher/jobs' && method === 'GET' && url.searchParams.has('since'))
        return json(res, 200, {
          ...queue.changes(url.searchParams.get('since')),
          generation: child ? generation : null,
        });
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
        const b = await body(req);
        const { record, preset, params, options } = validateJob(b);
        const { length } = await referenceBody(userDir, b.payload, preset.type);
        const upscaleSpec = await upscale.resolve(params.upscale);
        if (upscaleSpec && options.some((v) => /^(-+)?upscaler=/i.test(v)))
          throw new InputError('Duplicate upscaler settings');
        const checkedConfig = config;
        await commandFor(checkedConfig, root, preset, upscaleSpec, catalog);
        if (updatingModels || !sameLibrary(checkedConfig, config))
          throw new InputError('モデル設定が変更されました。再度実行してください');
        if (llm.status().busy) throw new InputError('LLM処理中です');
        return json(
          res,
          200,
          queue.add(record, preset, b.payload, {
            nativeBytes: length,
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
        if (!child && !engine.busy) {
          const occupied = await portOpen(activeConfig.telaPort);
          if (!child && !engine.busy) external = occupied;
        }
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
      if (route === '/launcher/presets' && method === 'POST') {
        await restoreBundledPresets(root, presetsDir);
        return json(res, 200, await listPresets());
      }
      if (route === '/launcher/presets' && method === 'GET') return json(res, 200, await presets());
      if (/^\/launcher\/presets\//.test(route)) {
        const name = presetName(decodeURIComponent(route.slice('/launcher/presets/'.length)));
        const file = path.join(presetsDir, `${name}.json`);
        if (method === 'PUT') {
          const p = validatePreset(await body(req));
          if (p.name !== name) throw new InputError('プリセット名が一致しません');
          await atomicJson(file, p);
          return json(res, 200, p);
        }
        if (method === 'DELETE') {
          if (name === config.defaultPreset || name === applied?.preset.name)
            throw new InputError('既定 / 適用中のプリセットは削除できません');
          await fs.unlink(file);
          return json(res, 200, { ok: true });
        }
      }
      if (route === '/launcher/config') {
        if (method === 'GET') return json(res, 200, storedConfig(config, root));
        if (method === 'PUT') {
          const incoming = await body(req);
          if (closing || engine.busy) throw new InputError('起動操作中');
          return await engine.run(async () => {
            if (Object.hasOwn(incoming, 'telaPath') && incoming.telaPath !== config.telaPath)
              throw new InputError('telaPath は user/launcher.config.json でのみ変更できます');
            const next = validateConfig({ ...incoming, telaPath: config.telaPath }, root);
            const changesLibrary = !sameLibrary(config, next);
            if (changesLibrary && (queue.active() || directRequests))
              throw new InputError(
                'ジョブの待機・実行・保存中はモデルとフォルダの対応を変更できません',
              );
            updatingModels = changesLibrary;
            try {
              if (next.comfyModels === path.resolve(root, defaultModelRoot))
                await prepareDefaultModels(root);
              if (!(await fs.stat(next.comfyModels)).isDirectory())
                throw new InputError('モデルルートにフォルダを指定してください');
              const stored = storedConfig(next, root);
              await atomicJson(configFile, stored);
              config = next;
              return json(res, 200, stored);
            } finally {
              updatingModels = false;
            }
          });
        }
      }
      if (route === '/launcher/preview' && method === 'POST')
        return json(res, 200, await commandFor(config, root, await body(req), undefined, catalog));
      if ((await handleUserRoute(req, res, url, generation)) !== false) return;
      if (route === '/launcher/restart' && method === 'POST') {
        const b = await body(req);
        return json(
          res,
          200,
          await manual(async () =>
            restartLocked(b.preset, b.force === true, await upscale.resolve(b.upscale)),
          ),
        );
      }
      if (route === '/launcher/stop' && method === 'POST') {
        const b = await body(req);
        await stop(b.force === true);
        return json(res, 200, status());
      }
      if (route === '/launcher/files' && method === 'GET')
        return json(res, 200, await listFiles(config, root, url.searchParams.get('dir')));
      if (route === '/launcher/validate-path' && method === 'POST') {
        const b = await body(req);
        if (typeof b.path !== 'string' || b.path.includes('\0'))
          throw new InputError('パスが不正です');
        const target = path.resolve(root, b.path);
        try {
          const st = await fs.stat(target);
          const children = [];
          if (st.isDirectory())
            for await (const entry of directoryEntries(target))
              if (entry.isDirectory()) children.push(entry.name);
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
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          return json(res, 200, { exists: false, path: target });
        }
      }
      if (route === '/launcher/browse' && method === 'GET') {
        const target = path.resolve(root, url.searchParams.get('path') || config.comfyModels);
        const dirs = [];
        for await (const entry of directoryEntries(target))
          if (entry.isDirectory()) dirs.push(entry.name);
        dirs.sort();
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
      if (res.headersSent) return res.destroy();
      if (e instanceof InputError || e instanceof URIError)
        return json(res, 400, { error: e.message });
      if (e?.code === 'ENOENT')
        return json(res, 404, { error: '指定されたファイルまたはフォルダがありません' });
      if (['EACCES', 'EPERM'].includes(e?.code))
        return json(res, 403, { error: 'ファイルまたはフォルダへのアクセスが拒否されました' });
      log('Launcher error: ' + (e?.code ?? e?.name ?? 'Unknown'));
      json(res, 500, { error: 'ランチャーの内部処理に失敗しました' });
    } finally {
      if (usingReferences) referenceUsers--;
    }
  });
  server.requestTimeout = 0;
  let closePromise;
  async function close() {
    closing = true;
    const results = await Promise.allSettled([
      llm.stop(),
      child ? stopOwned(true) : Promise.resolve(),
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
      (async () => {
        try {
          for (const done of browserSaves.values()) done(undefined, 'WebUIを終了しました');
          await queue.close();
        } finally {
          await history.flush();
        }
      })(),
    ]);
    const errors = results.filter((r) => r.status === 'rejected').map((r) => r.reason);
    if (!errors.length) await cleanupAfterStop();
    if (errors.length) throw new AggregateError(errors, 'WebUI終了処理に失敗しました');
  }
  return {
    server,
    restart,
    stop,
    presets,
    status,
    port: webPort,
    close() {
      return (closePromise ??= close());
    },
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const launcher = await createLauncher(ROOT, {
    development: process.argv.includes('--dev'),
  });
  launcher.server.listen(launcher.port, '127.0.0.1');
  await once(launcher.server, 'listening');
  console.log(`tela WebUI: http://127.0.0.1:${launcher.port}`);
  if (process.argv.includes('--open-browser')) {
    void openBrowser(launcher.port).catch((error) => console.error(error.message));
  }
  installShutdown(launcher);
}
