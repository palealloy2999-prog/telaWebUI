import { uiFetch } from './fixtures/session.mjs';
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

async function availablePort() {
  const reserve = http.createServer();
  reserve.listen(0, '127.0.0.1');
  await once(reserve, 'listening');
  const port = reserve.address().port;
  await new Promise((resolve) => reserve.close(resolve));
  return port;
}
test('managed child readiness, queue guard, restart and shutdown use only the owned PID', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-webui-lifecycle-'));
  const config = {
    telaPath: process.execPath,
    webPort: await availablePort(),
    telaPort: await availablePort(),
    comfyModels: path.join(root, 'models'),
    telaModels: 'user/data',
    defaultPreset: 'test',
    readyTimeoutMs: 5000,
    folderSources: {},
  };
  await fs.mkdir(path.join(config.comfyModels, 'diffusion_models'), { recursive: true });
  const headerJson = JSON.stringify({
    'blocks.0.attn.qkv_proj.weight': { dtype: 'I8', shape: [1], data_offsets: [0, 1] },
  });
  const header = Buffer.from(
    headerJson.padEnd(Math.ceil(Buffer.byteLength(headerJson) / 8) * 8, ' '),
  );
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(header.length));
  await fs.writeFile(
    path.join(config.comfyModels, 'diffusion_models', 'model.safetensors'),
    Buffer.concat([size, header, Buffer.from([0])]),
  );
  await fs.writeFile(path.join(root, 'launcher.config.json'), JSON.stringify(config));
  const children = [];
  const keys = new Set();
  const app = await createLauncher(root, {
    spawnEngine(executable, argv, options) {
      assert.equal(executable, process.execPath);
      assert.ok(options.env.TELA_API_KEY);
      assert.ok(!keys.has(options.env.TELA_API_KEY));
      keys.add(options.env.TELA_API_KEY);
      assert.ok(!argv.includes(options.env.TELA_API_KEY));
      assert.equal(argv[0], 'serve');
      assert.ok(argv.includes('dit=int8'));
      const child = spawn(
        executable,
        [fileURLToPath(new URL('./fixtures/tela-engine.mjs', import.meta.url)), ...argv.slice(1)],
        options,
      );
      children.push(child);
      return child;
    },
  });
  app.server.listen(config.webPort, '127.0.0.1');
  await once(app.server, 'listening');
  t.after(async () => {
    await app.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const preset = {
    name: 'test',
    label: 'Test',
    checkpoint: 'model.safetensors',
    quant: {},
    loras: [],
    textEncoder: '',
    platoKey: '',
    spark: true,
    extraFlags: [],
    defaults: {},
  };
  const starting = app.restart(preset);
  const duringStartup = await uiFetch(`http://127.0.0.1:${config.webPort}/tela/v1/videos`, {
    method: 'POST',
    body: '{}',
  });
  assert.equal(duringStartup.status, 409);
  const first = await starting;
  assert.equal(first.running, true);
  assert.equal(first.external, false);
  await assert.rejects(app.restart(preset), /キュー/);
  assert.equal(app.status().pid, first.pid);
  await assert.rejects(app.stop(), /キュー/);
  const second = await app.restart(preset, true);
  assert.notEqual(second.pid, first.pid);
  assert.equal(second.generation, 2);
  assert.equal(children[0].exitCode !== null || children[0].signalCode !== null, true);
  await app.stop(true);
  assert.equal(app.status().running, false);
  assert.equal(children.length, 2);
  assert.equal(children[1].exitCode !== null || children[1].signalCode !== null, true);
});
