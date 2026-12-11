import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { once } from 'node:events';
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
  await fs.writeFile(
    path.join(config.comfyModels, 'diffusion_models', 'model.safetensors'),
    'stub',
  );
  await fs.writeFile(path.join(root, 'launcher.config.json'), JSON.stringify(config));
  await fs.writeFile(
    path.join(root, 'serve'),
    `
    const http = require('node:http');
    const port = Number(process.argv[process.argv.indexOf('--listen') + 1].split(':')[1]);
    const server = http.createServer((req,res) => {
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify({ready:true,jobs_queued:1,jobs_in_progress:0}));
    });
    server.listen(port, '127.0.0.1', () => console.log('fake tela ready'));
    process.on('SIGTERM', () => server.close(() => process.exit(0)));
  `,
  );
  const app = await createLauncher(root);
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
  const duringStartup = await fetch(`http://127.0.0.1:${config.webPort}/tela/v1/videos`, {
    method: 'POST',
    body: '{}',
  });
  assert.equal(duringStartup.status, 409);
  const first = await starting;
  assert.equal(first.running, true);
  assert.equal(first.external, false);
  await assert.rejects(app.restart(preset), /キュー/);
  assert.equal(app.status().pid, first.pid);
  const second = await app.restart(preset, true);
  assert.notEqual(second.pid, first.pid);
  assert.equal(second.generation, 2);
  await app.stop(true);
  assert.equal(app.status().running, false);
});
