import { uiSession } from './session.mjs';
import http from 'node:http';
import { createHistory } from './history.mjs';
import { createQueue } from './queue.mjs';
import { createEngineLock } from './engine-lock.mjs';
import { clearUnusedReferences } from './reference-cleanup.mjs';
import { InputError } from '../shared/input-error.mjs';
import { createUpscale } from './upscale.mjs';
import { userRoutes } from './user-routes.mjs';
import { recordKind } from '../shared/workspace.mjs';
import { submitNative } from './native-submit.mjs';
import { createLlm } from './llm.mjs';
import { installShutdown } from './shutdown.mjs';
import { openBrowser } from './browser.mjs';
import { manageCache } from './cache.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { listen } from './listen.mjs';
import { ensureBuild } from '../scripts/ui-build.mjs';
import { createCpuUsageReader, createGpuMemoryReader } from './memory.mjs';
import { createSavedArtifacts } from './saved-videos.mjs';
import { initializeUserData } from './user-data.mjs';
import { createModelCatalog, validateConfig } from './core.mjs';
import { createEngineManager, portOpen } from './engine-manager.mjs';
import { createRuntimeConfig } from './runtime-config.mjs';
import { createJobCompletion } from './job-completion.mjs';
import { jobRoutes } from './job-routes.mjs';
import { settingsRoutes } from './settings-routes.mjs';
import { engineRoutes } from './engine-routes.mjs';
import { body, json, serveStatic, sendError } from './http.mjs';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export async function createLauncher(
  root = ROOT,
  {
    readGpuMemory = createGpuMemoryReader(),
    spawnEngine = spawn,
    development = false,
    start = false,
    build = false,
    browser = false,
    telaFork = false,
  } = {},
) {
  const logs = [];
  const log = (line) => {
    logs.push(`${new Date().toISOString()} ${line}`);
    if (logs.length > 2000) logs.splice(0, logs.length - 2000);
  };

  const data = await initializeUserData(root, { log, checkConfig: validateConfig });
  const { webPort } = data.config;
  const server = http.createServer();
  const pending = (req, res) => {
    if (req.method === 'HEAD' && req.url === '/launcher/instance')
      res.setHeader('X-Tela-WebUI', 'starting');
    res.writeHead(503).end();
  };
  if (start) {
    server.on('request', pending);
    if (!(await listen(server, webPort))) {
      console.log('tela WebUIはすでに起動しています。');
      if (browser) await openBrowser(webPort);
      return null;
    }
  }
  try {
    if (build) await ensureBuild(root);
    const launcher = await assemble({
      root,
      server,
      data,
      readGpuMemory,
      spawnEngine,
      development,
      telaFork,
      logs,
      log,
    });
    server.off('request', pending);
    return launcher;
  } catch (error) {
    if (server.listening) server.close();
    throw error;
  }
}

async function assemble({
  root,
  server,
  data,
  readGpuMemory,
  spawnEngine,
  development,
  telaFork,
  logs,
  log,
}) {
  const { userDir, configFile, presetsDir, config: stored } = data;
  const readCpuUsage = createCpuUsageReader();
  readCpuUsage();
  const savedArtifacts = await createSavedArtifacts(userDir, log);
  const catalog = createModelCatalog();
  const upscale = createUpscale(root, log, catalog);
  let closing = false;
  const engineLock = createEngineLock();
  const isClosing = () => closing;
  // These callbacks are only invoked after assembly, once the server accepts requests.
  const queueActive = () => queue.active();
  const hasWork = () => queueActive() || engineApi.hasRequests();
  const runtime = createRuntimeConfig({
    root,
    configFile,
    stored,
    engineLock,
    isClosing,
    hasWork,
    telaFork,
  });
  const webPort = runtime.current.webPort;
  const authorize = uiSession(webPort, development);
  const outputDirectory = (job) =>
    recordKind(job) === 'image'
      ? runtime.current.imageSaveDirectory
      : runtime.current.saveDirectory;
  const llm = await createLlm(root, {
    log,
    modelRoot: () => runtime.snapshot().comfyModels,
    async beforeRun(settings) {
      if (closing || engineLock.busy || hasWork())
        throw new InputError('動画処理中はLLMを実行できません');
      const health = await tela.getHealth();
      if (
        health?.jobs_queued ||
        health?.jobs_in_progress ||
        ((tela.running || health) && !health?.ready)
      )
        throw new InputError('telaの起動・動画処理が終わるまでお待ちください');
      if (settings.device === 'CUDA' && health) await tela.nativeRequest('/free', 'POST', {});
    },
  });
  const tela = createEngineManager({
    root,
    userDir,
    webPort,
    log,
    spawnEngine,
    retainedVideos: () => history.retainedVideos(),
    readCpuUsage,
    engineLock,
    runtime,
    catalog,
    llm,
    queueActive,
    isClosing,
  });
  const { nativeRequest, nativeFetch, status, stop, restart } = tela;
  const completion = createJobCompletion({ root, nativeFetch, savedArtifacts });

  const queue = createQueue({
    onChange: () => {
      void history.write().catch((error) => log(error.message));
    },
    prepare: tela.prepare,
    log,
    running: () => tela.running,
    submit: (payload, signal, kind) =>
      submitNative({ nativeRequest, nativeFetch, userDir, telaFork }, payload, signal, kind),
    video: (id) => nativeRequest(`/v1/videos/${encodeURIComponent(id)}`),
    cancel: (id) => nativeRequest(`/v1/videos/${encodeURIComponent(id)}`, 'DELETE'),
    recover: tela.recover,
    finish: completion.finish,
  });
  const history = await createHistory(userDir, queue, savedArtifacts, log);
  if (!(await portOpen(runtime.current.telaPort)))
    await manageCache(userDir, 'startup', history.retainedVideos()).catch((error) =>
      log(error.message),
    );
  const handleUserRoute = userRoutes({
    log,
    root,
    userDir,
    history,
    savedVideos: savedArtifacts,
    queue,
    save: completion.save,
    outputDirectory,
  });
  const engineApi = engineRoutes({ root, tela, engineLock, llm, logs, upscale, readGpuMemory });
  const settings = settingsRoutes({ root, presetsDir, log, runtime, catalog, tela, upscale });
  const handleJobRoute = jobRoutes({
    root,
    userDir,
    queue,
    tela,
    llm,
    runtime,
    upscale,
    catalog,
    completion,
    outputDirectory,
  });
  let referenceUsers = 0;
  let cleaning = false;
  server.on('request', async (req, res) => {
    let usingReferences = false;
    try {
      const url = new URL(req.url, `http://127.0.0.1:${webPort}`),
        route = url.pathname,
        method = req.method;
      const access = authorize(req, route);
      if (!access) return json(res, 403, { error: 'WebUI session or origin rejected' });
      if (method === 'HEAD' && route === '/launcher/instance') {
        res.writeHead(204, { 'X-Tela-WebUI': 'ready' }).end();
        return;
      }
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
      if (route === '/launcher/cache' && method === 'GET')
        return json(res, 200, await manageCache(userDir));
      if (route === '/launcher/cache' && method === 'DELETE') {
        const { scope } = await body(req, 1024);
        if (!['tmp', 'prompts', 'weights', 'all', 'references'].includes(scope))
          return json(res, 400, { error: 'Invalid cache scope' });
        if (closing || tela.running || engineLock.busy || hasWork())
          return json(res, 409, {
            error: 'Stop tela and finish queued jobs first.',
          });
        if (scope === 'references' && referenceUsers)
          return json(res, 409, { error: '参照ファイルを使用中です' });
        return await engineLock.run(async () => {
          cleaning = scope === 'references';
          try {
            if (await tela.portInUse()) return json(res, 409, { error: 'Stop tela first.' });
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
      // A matched handler owns the response, including asynchronous streams.
      if (route.startsWith('/launcher/jobs')) {
        if ((await handleJobRoute(req, res, url)) !== false) return;
      } else if (route.startsWith('/launcher/') || route.startsWith('/tela/')) {
        if ((await engineApi.handle(req, res, url)) !== false) return;
        if ((await settings.handle(req, res, url)) !== false) return;
        if ((await handleUserRoute(req, res, url, tela.generation)) !== false) return;
      }
      if (route.startsWith('/launcher/')) return json(res, 404, { error: 'APIがありません' });
      return await serveStatic(root, req, res, route);
    } catch (e) {
      return sendError(res, e, log);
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
      tela.shutdown(),
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
      (async () => {
        try {
          completion.close();
          await queue.close();
        } finally {
          await history.flush();
        }
      })(),
    ]);
    const errors = results.filter((r) => r.status === 'rejected').map((r) => r.reason);
    if (!errors.length) await tela.cleanupAfterStop();
    if (errors.length) throw new AggregateError(errors, 'WebUI終了処理に失敗しました');
  }
  return {
    server,
    restart,
    stop,
    presets: settings.presets,
    status,
    port: webPort,
    close() {
      return (closePromise ??= close());
    },
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const launcher = await createLauncher(ROOT, {
      development: process.argv.includes('--dev'),
      telaFork: process.argv.includes('--tela-fork'),
      start: true,
      build: process.argv.includes('--ensure-build'),
      browser: process.argv.includes('--open-browser'),
    });
    if (launcher) {
      console.log(`tela WebUI: http://127.0.0.1:${launcher.port}`);
      if (process.argv.includes('--open-browser')) {
        void openBrowser(launcher.port).catch((error) => console.error(error.message));
      }
      installShutdown(launcher);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
