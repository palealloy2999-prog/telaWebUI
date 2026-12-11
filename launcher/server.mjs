import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { startupFailure } from './errors.mjs';
import { createGpuMemoryReader } from './memory.mjs';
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
  { readGpuMemory = createGpuMemoryReader(), spawnEngine = spawn } = {},
) {
  const { userDir, configFile, presetsDir } = await initializeUserData(root);
  const savedVideos = await createSavedVideos(userDir);
  let config = validateConfig(JSON.parse(await fs.readFile(configFile, 'utf8')), root);
  const webPort = config.webPort;
  let activeConfig = structuredClone(config);
  let child = null,
    applied = null,
    startedAt = null,
    external = false,
    busy = false,
    lastError = null,
    generation = 0;
  const logs = [];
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
    try {
      const r = await fetch(`http://127.0.0.1:${activeConfig.telaPort}/health`, {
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
      const killer = spawn('taskkill', ['/PID', String(proc.pid), '/T'], {
        windowsHide: true,
      });
      await once(killer, 'close');
    } else proc.kill('SIGTERM');
    const deadline = Date.now() + 3000;
    while (proc.exitCode === null && proc.signalCode === null && Date.now() < deadline)
      await sleep(100);
    if (proc.exitCode === null && proc.signalCode === null) {
      if (process.platform === 'win32') {
        const killer = spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
          windowsHide: true,
        });
        await once(killer, 'close');
      } else proc.kill('SIGKILL');
      if (proc.exitCode === null && proc.signalCode === null)
        await Promise.race([once(proc, 'close'), sleep(5000)]);
    }
    if (proc.exitCode === null && proc.signalCode === null)
      throw new Error('旧telaの終了を確認できません。再起動を中止');
    if (child === proc) child = null;
    applied = null;
  }
  async function restart(raw, force = false) {
    if (busy) throw new Error('起動操作中です');
    busy = true;
    lastError = null;
    try {
      const p = validatePreset(raw);
      const command = await commandFor(config, root, p);
      await fs.access(command.executable);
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
      const proc = spawnEngine(command.executable, command.argv, {
        cwd: root,
        shell: false,
        windowsHide: true,
        env: {
          ...process.env,
          ...command.env,
          PATH: `${path.join(root, 'runtime', 'tools')}${path.delimiter}${path.dirname(command.executable)}${path.delimiter}${process.env.PATH || ''}`,
        },
      });
      child = proc;
      applied = { ...command, preset: p };
      startedAt = Date.now();
      generation++;
      const startupOutput = [];
      let exitCode = null;
      const capture = (line) => {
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
          child = null;
          applied = null;
        }
      });
      proc.on('exit', (code, signal) => {
        exitCode = code;
        log(`tela終了 code=${code} signal=${signal}`);
        if (child === proc) child = null;
      });
      const end = Date.now() + config.readyTimeoutMs;
      while (Date.now() < end) {
        if (child !== proc) throw new Error(lastError || startupFailure(startupOutput, exitCode));
        try {
          const r = await fetch(`http://127.0.0.1:${activeConfig.telaPort}/readyz`, {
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
      memory: { ramUsedBytes, ramTotalBytes },
    };
  }
  async function presets() {
    const files = await fs.readdir(presetsDir);
    return Promise.all(
      files
        .filter((f) => /^[\w-]+\.json$/.test(f))
        .map(async (f) =>
          validatePreset(JSON.parse(await fs.readFile(path.join(presetsDir, f), 'utf8'))),
        ),
    );
  }
  function proxy(req, res, url) {
    const headers = { ...req.headers, host: `127.0.0.1:${activeConfig.telaPort}` };
    delete headers.origin;
    const upstream = http.request(
      {
        host: '127.0.0.1',
        port: activeConfig.telaPort,
        path: url.pathname.slice(5) + url.search,
        method: req.method,
        headers,
      },
      (reply) => {
        res.writeHead(reply.statusCode, {
          ...reply.headers,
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
  const server = http.createServer(async (req, res) => {
    try {
      // Loopback binding alone does not prevent malicious websites from calling localhost.
      const host = req.headers.host;
      if (!host || ![`127.0.0.1:${webPort}`, `localhost:${webPort}`].includes(host))
        return json(res, 403, { error: 'Hostを拒否' });
      if (
        req.headers.origin &&
        ![
          `http://127.0.0.1:${webPort}`,
          `http://localhost:${webPort}`,
          'http://127.0.0.1:5173',
          'http://localhost:5173',
        ].includes(req.headers.origin)
      )
        return json(res, 403, { error: 'Originを拒否' });
      if (req.headers['sec-fetch-site'] === 'cross-site')
        return json(res, 403, { error: 'cross-siteを拒否' });
      const url = new URL(req.url, `http://127.0.0.1:${webPort}`),
        route = url.pathname,
        method = req.method;
      if (route.startsWith('/tela/')) {
        if (busy && method === 'POST' && route === '/tela/v1/videos')
          return json(res, 409, {
            error: { message: 'tela起動操作中です。準備完了後に送信してください' },
          });
        return proxy(req, res, url);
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
        if (method === 'GET') return json(res, 200, config);
        if (method === 'PUT') {
          if (busy) throw new Error('起動操作中');
          const next = validateConfig(await body(req), root);
          if (next.comfyModels) await fs.access(next.comfyModels);
          await atomicJson(configFile, next);
          config = next;
          return json(res, 200, config);
        }
      }
      if (route === '/launcher/preview' && method === 'POST')
        return json(res, 200, await commandFor(config, root, await body(req)));
      if (route === '/launcher/user-state' && method === 'GET') {
        const [generation, history, preferences] = await Promise.all(
          ['generation.json', 'history.json', 'preferences.json'].map((name) =>
            readUserJson(userDir, name),
          ),
        );
        return json(res, 200, { generation, history, preferences });
      }
      if (route.startsWith('/launcher/saved-videos/') && ['GET', 'HEAD'].includes(method)) {
        const file = await savedVideos.resolve(
          decodeURIComponent(route.slice('/launcher/saved-videos/'.length)),
          config,
        );
        if (!file) return json(res, 404, { error: '保存済み動画が見つかりません' });
        await streamSavedVideo(req, res, file);
        return;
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
        await atomicJson(path.join(userDir, 'history.json'), value);
        return json(res, 200, { ok: true });
      }
      if (route === '/launcher/preferences' && method === 'PUT') {
        const value = await body(req);
        if (typeof value?.autoSave !== 'boolean') throw new Error('設定の形式が不正です');
        if (value.embedMetadata !== undefined && typeof value.embedMetadata !== 'boolean')
          throw new Error('META設定の形式が不正です');
        await atomicJson(path.join(userDir, 'preferences.json'), {
          autoSave: value.autoSave,
          embedMetadata: value.embedMetadata ?? true,
        });
        return json(res, 200, { ok: true });
      }
      if (route === '/launcher/save-output' && method === 'POST') {
        const { job, embedMetadata } = await body(req);
        const saved = await saveOutput(
          config.saveDirectory,
          job,
          (id) =>
            fetch(
              `http://127.0.0.1:${activeConfig.telaPort}/v1/videos/${encodeURIComponent(id)}/content`,
              { signal: AbortSignal.timeout(60000) },
            ),
          embedMetadata === true,
        );
        await savedVideos.register(job.localId || job.telaJobId, saved.savedPath);
        return json(res, 200, saved);
      }
      if (route === '/launcher/restart' && method === 'POST') {
        const b = await body(req);
        return json(res, 200, await restart(b.preset, b.force === true));
      }
      if (route === '/launcher/stop' && method === 'POST') {
        if (busy) throw new Error('起動操作中');
        const b = await body(req);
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
      if (child) await stop(true);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const launcher = await createLauncher();
  launcher.server.listen(launcher.port, '127.0.0.1');
  await once(launcher.server, 'listening');
  console.log(`tela WebUI: http://127.0.0.1:${launcher.port}`);
  if (!process.argv.includes('--no-tela')) {
    launcher
      .restart(
        (await launcher.presets()).find(
          (p) => p.name === launcher.status().activeConfig.defaultPreset,
        ),
      )
      .catch((e) => console.error(`起動設定から修正してください: ${e.message}`));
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
