import { randomBytes } from 'node:crypto';
import { InputError } from '../shared/input-error.mjs';
import net from 'node:net';
import os from 'node:os';
import { manageCache } from './cache.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { startupFailure } from './errors.mjs';
import { createNativeClient } from './native-client.mjs';
import { commandFor, prepareModelView, validatePreset } from './core.mjs';
import { sameLibrary } from './runtime-config.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function killWindowsTree(pid, force) {
  const executable = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'taskkill.exe');
  const args = ['/PID', String(pid), '/T'];
  if (force) args.push('/F');
  await once(spawn(executable, args, { windowsHide: true }), 'close');
}

export function portOpen(port) {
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
// The manager alone owns the child handle, its credentials and active config.
export function createEngineManager({
  root,
  userDir,
  webPort,
  log,
  spawnEngine,
  retainedVideos = () => [],
  readCpuUsage,
  engineLock,
  runtime,
  catalog,
  llm,
  queueActive,
  isClosing,
}) {
  let nativeKey;
  let activeConfig = structuredClone(runtime.current);
  let child = null,
    applied = null,
    startedAt = null,
    external = false,
    lastError = null,
    generation = 0;
  const { nativeFetch, nativeRequest, proxy } = createNativeClient(() => ({
    key: child ? nativeKey : null,
    port: activeConfig.telaPort,
  }));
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
    if (isClosing()) {
      // Use the owned handle immediately, even if taskkill cannot be started.
      proc.kill('SIGKILL');
    } else if (process.platform === 'win32') {
      await killWindowsTree(proc.pid, false);
    } else proc.kill('SIGTERM');
    const deadline = Date.now() + 3000;
    while (proc.exitCode === null && proc.signalCode === null && Date.now() < deadline)
      await sleep(100);
    if (proc.exitCode === null && proc.signalCode === null) {
      if (process.platform === 'win32') {
        await killWindowsTree(proc.pid, true);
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
    if (isClosing()) throw new InputError('WebUIを終了中です');
    if (llm.status().busy) throw new InputError('LLM処理中です');
    if (queueActive() || engineLock.busy) throw new InputError('ジョブまたは起動操作中です');
    return engineLock.run(operation);
  }
  async function portInUse() {
    const config = runtime.current;
    return (
      (await portOpen(activeConfig.telaPort)) ||
      (config.telaPort !== activeConfig.telaPort && (await portOpen(config.telaPort)))
    );
  }
  async function cleanupAfterStop() {
    if (child || (await portInUse())) return;
    await manageCache(userDir, 'shutdown', retainedVideos()).catch((error) => log(error.message));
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
    if (isClosing()) throw new InputError('WebUIを終了中です');
    const config = runtime.current;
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
      if (isClosing()) throw new InputError('WebUIを終了中です');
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
      busy: engineLock.busy,
      lastError,
      generation,
      activeConfig,
      launcherRestartRequired: runtime.current.webPort !== webPort,
      memory: { ramUsedBytes, ramTotalBytes, cpuUsage: readCpuUsage() },
      llm: llm.status(),
    };
  }
  function prepare(preset, upscaleSpec) {
    return engineLock.run(async () => {
      const config = runtime.current;
      if (isClosing()) throw new InputError('WebUIを終了中です');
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
    });
  }
  async function inspect() {
    if (!child && !engineLock.busy) {
      const occupied = await portOpen(activeConfig.telaPort);
      if (!child && !engineLock.busy) external = occupied;
    }
    return status();
  }
  return {
    status,
    inspect,
    stop,
    restart,
    prepare,
    nativeFetch,
    nativeRequest,
    proxy,
    getHealth,
    portInUse,
    cleanupAfterStop,
    get external() {
      return external;
    },
    get running() {
      return !!child;
    },
    get generation() {
      return generation;
    },
    get preset() {
      return applied?.preset;
    },
    get activeConfig() {
      return activeConfig;
    },
    restartWithUpscale(raw, force, resolve) {
      return manual(async () => restartLocked(raw, force, await resolve()));
    },
    recover: () => engineLock.run(() => stopOwned(true)),
    shutdown: () => (child ? stopOwned(true) : Promise.resolve()),
  };
}
