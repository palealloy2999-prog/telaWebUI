import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createLauncher } from '../launcher/server.mjs';
import { atomicJson, readJson } from '../launcher/json-store.mjs';
import { createLlm } from '../launcher/llm.mjs';

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela JSON 日本語 '));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
test('launcher quarantines only bad files, keeps good presets and continues with defaults', async (t) => {
  const root = await temporary(t);
  await fs.cp(new URL('../defaults/', import.meta.url), path.join(root, 'defaults'), {
    recursive: true,
  });
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const template = path.join(root, 'defaults', 'launcher.config.example.json');
  await atomicJson(template, { ...(await readJson(template)), webPort: port });
  const user = path.join(root, 'user'),
    presets = path.join(user, 'presets');
  await fs.mkdir(presets, { recursive: true });
  const good = await fs.readFile(path.join(root, 'defaults/presets/ref2va-int8.json'));
  await fs.writeFile(path.join(presets, 'ref2va-int8.json'), good);
  const bad = {
    'launcher.config.json': '{"webPort":',
    'history.json': '[{"localId":"unfinished"',
    'image-history.json': '{}',
    'history-limits.json': '{"image":-1}',
    'saved-videos.json': 'invalid',
    'llm.config.json': '{"mode":"unsupported"}',
    'preferences.json': '{',
    'generation.json': '{',
    'image-generation.json': '{',
    'upscale.json': '{',
    'presets/minimax-h3-image-int8.json': '[',
    'presets/broken.json': '{"prompt":"private text"',
    'presets/invalid.json': '{"name":"invalid"}',
  };
  for (const [file, data] of Object.entries(bad)) await fs.writeFile(path.join(user, file), data);
  const app = await createLauncher(root, { readGpuMemory: async () => null });
  t.after(() => app.close());
  assert.equal(app.port, port);
  app.server.listen(port, '127.0.0.1');
  await once(app.server, 'listening');
  async function get(route) {
    const response = await fetch(
      'http://127.0.0.1:' + app.server.address().port + '/launcher/' + route,
    );
    assert.equal(response.status, 200, route);
    return response.json();
  }
  assert.equal((await get('llm')).model, '');
  assert.deepEqual((await get('upscale')).choices, []);
  const state = await get('user-state');
  assert.deepEqual(state.historyLimits, { video: 5, image: 5 });
  assert.equal(state.generation, null);
  const lists = await Promise.all([get('presets'), get('presets')]);
  for (const list of lists) {
    assert.ok(list.some((p) => p.name === 'ref2va-int8'));
    assert.ok(list.some((p) => p.type === 'image' && p.name === 'minimax-h3-image-int8'));
    assert.ok(!list.some((p) => p.name === 'invalid'));
  }
  assert.deepEqual(await fs.readFile(path.join(presets, 'ref2va-int8.json')), good);
  const lines = (await get('logs')).lines.join('\n');
  assert.ok(!lines.includes('private text'));
  for (const [file, data] of Object.entries(bad)) {
    const dir = path.dirname(path.join(user, file));
    const backups = (await fs.readdir(dir)).filter((n) =>
      n.startsWith(path.basename(file) + '.corrupt-'),
    );
    assert.equal(backups.length, 1, file);
    assert.equal(await fs.readFile(path.join(dir, backups[0]), 'utf8'), data);
    assert.ok(lines.includes(backups[0]), file);
  }
  assert.equal(
    JSON.parse(await fs.readFile(path.join(user, 'launcher.config.json'))).webPort,
    port,
  );
});
test('BOM, missing file and I/O errors are not corrupt JSON; optional LLM can stay disabled', async (t) => {
  const root = await temporary(t);
  const file = path.join(root, 'user', 'llm.config.json'),
    logs = [];
  const log = (message) => logs.push(message);
  assert.equal(await readJson(file, { log }), null);
  await fs.mkdir(path.dirname(file));
  await fs.writeFile(file, '\uFEFF{"key":"日本語"}');
  assert.deepEqual(await readJson(file, { log }), { key: '日本語' });
  const read = fs.readFile;
  t.mock.method(fs, 'readFile', async (name, ...args) => {
    if (name === file) throw Object.assign(Error('unreadable'), { code: 'EIO' });
    return read(name, ...args);
  });
  await assert.rejects(readJson(file, { log }), { code: 'EIO' });
  assert.deepEqual(logs, []);
  const llm = await createLlm(root, { log });
  assert.equal(llm.status().configured, false);
  assert.match(logs[0], /EIO/);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ['llm.config.json']);
});
test('atomicJson syncs and closes before rename, retries locks and cleans up on failure', async (t) => {
  const root = await temporary(t),
    file = path.join(root, 'state.json');
  const open = fs.open,
    rename = fs.rename;
  let synced = false,
    closed = false,
    calls = 0;
  t.mock.method(fs, 'open', async (...args) => {
    const handle = await open(...args);
    const sync = handle.sync.bind(handle),
      close = handle.close.bind(handle);
    handle.sync = async () => {
      await sync();
      synced = true;
    };
    handle.close = async () => {
      await close();
      closed = true;
    };
    return handle;
  });
  t.mock.method(fs, 'rename', async (...args) => {
    assert.ok(synced && closed);
    if (++calls < 3) throw Object.assign(Error('locked'), { code: 'EPERM' });
    return rename(...args);
  });
  await atomicJson(file, { v: 1 });
  assert.equal(calls, 3);
  fs.rename.mock.mockImplementation(async () => {
    throw Object.assign(Error('locked'), { code: 'EBUSY' });
  });
  await assert.rejects(atomicJson(file, { v: 2 }), { code: 'EBUSY' });
  assert.deepEqual(await fs.readdir(root), ['state.json']);
  assert.deepEqual(await readJson(file), { v: 1 });
  fs.rename.mock.restore();
  await Promise.all([atomicJson(file, { v: 3 }), atomicJson(file, { v: 4 })]);
  assert.deepEqual(await readJson(file), { v: 4 });
});
