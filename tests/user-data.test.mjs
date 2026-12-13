import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Readable } from 'node:stream';
import {
  initializeUserData,
  storeReference,
  referenceFile,
  saveGeneration,
  readUserJson,
} from '../launcher/user-data.mjs';
import { initializeUserState } from '../webui/src/user-state.mjs';
import { commandFor, prepareModelView, validateConfig } from '../launcher/core.mjs';

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-user-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
test('fresh defaults resolve local Models folders independently of the current working directory', async (t) => {
  const root = await temporary(t);
  await fs.mkdir(path.join(root, 'defaults'), { recursive: true });
  await fs.copyFile(
    new URL('../defaults/launcher.config.example.json', import.meta.url),
    path.join(root, 'defaults', 'launcher.config.example.json'),
  );
  await fs.mkdir(path.join(root, 'defaults', 'presets'), { recursive: true });
  await fs.copyFile(
    new URL('../defaults/presets/ref2va-int8.json', import.meta.url),
    path.join(root, 'defaults', 'presets', 'ref2va-int8.json'),
  );
  const { configFile, presetsDir } = await initializeUserData(root);
  const config = validateConfig(JSON.parse(await fs.readFile(configFile, 'utf8')), root);
  assert.equal(config.comfyModels, path.join(root, 'Models'));
  assert.deepEqual(config.folderSources, {});
  for (const folder of ['diffusion_models', 'text_encoders', 'vae', 'loras', 'plato_keys'])
    assert.ok((await fs.stat(path.join(config.comfyModels, folder))).isDirectory());
  assert.equal(
    validateConfig({ ...config, comfyModels: 'Models' }, root).comfyModels,
    path.join(root, 'Models'),
  );
  const preset = JSON.parse(await fs.readFile(path.join(presetsDir, 'ref2va-int8.json'), 'utf8'));
  const header = Buffer.from(
    JSON.stringify({
      'blocks.0.attn.qkv_proj.weight': { dtype: 'I8', shape: [1], data_offsets: [0, 1] },
    }),
  );
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(header.length));
  const checkpoint = path.join(config.comfyModels, 'diffusion_models', preset.checkpoint);
  await fs.writeFile(checkpoint, Buffer.concat([size, header, Buffer.from([0])]));
  const command = await commandFor(config, root, preset);
  assert.equal(command.argv[command.argv.indexOf('--checkpoint') + 1], checkpoint);
  await prepareModelView(config, root);
  assert.equal(
    await fs.realpath(path.join(command.env.COMFYUI_MODELS, 'vae')),
    await fs.realpath(path.join(config.comfyModels, 'vae')),
  );
  assert.equal(
    await fs.realpath(path.join(command.env.COMFYUI_MODELS, 'text_encoders')),
    await fs.realpath(path.join(config.comfyModels, 'text_encoders')),
  );
});
test('migration preserves model roots and private presets while moving logs/cache and keeping newer user settings', async (t) => {
  const root = await temporary(t);
  await fs.mkdir(path.join(root, 'presets'));
  await fs.mkdir(path.join(root, 'runtime', 'cache'), { recursive: true });
  await fs.mkdir(path.join(root, 'runtime', 'tela-data', 'models'), { recursive: true });
  const modelRoot = path.join(root, 'external-models');
  await fs.writeFile(
    path.join(root, 'launcher.config.json'),
    JSON.stringify({
      comfyModels: modelRoot,
      telaModels: 'runtime/tela-data/models',
      saveDirectory: path.join(root, 'exports'),
    }),
  );
  await fs.writeFile(path.join(root, 'presets', 'private.json'), '{"label":"private preference"}');
  await fs.writeFile(path.join(root, 'runtime', 'cache', 'prompt.txt'), 'private prompt');
  await fs.writeFile(path.join(root, 'runtime', 'doctor.json'), '{"personalPath":"private"}');
  const paths = await initializeUserData(root);
  const config = JSON.parse(await fs.readFile(paths.configFile, 'utf8'));
  assert.equal(config.comfyModels, modelRoot);
  assert.equal(config.telaModels, 'user/tela-data/models');
  assert.equal(
    await fs.readFile(path.join(paths.userDir, 'cache', 'prompt.txt'), 'utf8'),
    'private prompt',
  );
  assert.equal(
    await fs.readFile(path.join(paths.presetsDir, 'private.json'), 'utf8'),
    '{"label":"private preference"}',
  );
  await assert.rejects(fs.access(path.join(root, 'launcher.config.json')));
  await assert.rejects(fs.access(path.join(root, 'runtime', 'doctor.json')));
  await fs.writeFile(
    paths.configFile,
    JSON.stringify({ ...config, saveDirectory: path.join(root, 'new-exports') }),
  );
  await initializeUserData(root);
  assert.equal(
    JSON.parse(await fs.readFile(paths.configFile, 'utf8')).saveDirectory,
    path.join(root, 'new-exports'),
  );
});
test('reference storage deduplicates immutable blobs and does not accept caller-controlled paths', async (t) => {
  const user = path.join(await temporary(t), 'user');
  const first = await storeReference(user, Readable.from(['private reference']));
  const second = await storeReference(user, Readable.from(['private reference']));
  assert.equal(first.storageKey, second.storageKey);
  assert.equal((await fs.readdir(path.join(user, 'references'))).length, 1);
  assert.equal(
    await fs.readFile(await referenceFile(user, first.storageKey), 'utf8'),
    'private reference',
  );
  const saved = await saveGeneration(user, {
    version: 1,
    prompt: 'private prompt',
    draft: { original: '元の入力', output: 'private prompt', useLlm: true },
    params: { seed: 42 },
    refs: [
      {
        name: 'ref.png',
        kind: 'picture',
        storageKey: first.storageKey,
        storedPath: '../../outside',
      },
    ],
  });
  assert.equal(saved.refs[0].storedPath, `references/${first.storageKey}.bin`);
  assert.equal((await readUserJson(user, 'generation.json')).prompt, 'private prompt');
  assert.equal((await readUserJson(user, 'generation.json')).draft.original, '元の入力');
  await assert.rejects(referenceFile(user, '../secret'), /ID/);
  await assert.rejects(storeReference(user, Readable.from(['too large']), 2), /256MiB/);
  assert.equal((await fs.readdir(path.join(user, 'references'))).length, 1);
});
test('browser migration imports only missing state and preserves explicit empty history / disabled autosave', async () => {
  const calls = [];
  const legacy = {
    jobs: [{ localId: 'old' }],
    autoSave: false,
    'generation-input': { prompt: 'old prompt' },
    directory: 'legacy-handle',
  };
  const service = {
    userState: async () => ({ history: null, preferences: null, generation: null }),
    saveHistory: async (value) => calls.push(['history', value]),
    savePreferences: async (value) => calls.push(['preferences', value]),
    saveGeneration: async (value) => calls.push(['generation', value]),
    loadGeneration: async (value) => value,
  };
  const imported = await initializeUserState(service, async (key) => legacy[key]);
  assert.equal(imported.auto, false);
  assert.equal(imported.embed, false);
  assert.equal(imported.saved.prompt, 'old prompt');
  assert.equal(calls.length, 3);
  calls.length = 0;
  service.userState = async () => ({
    history: [],
    preferences: { autoSave: false, embedMetadata: false },
    generation: { prompt: 'disk prompt' },
  });
  const selected = await initializeUserState(service, async (key) => {
    assert.equal(key, 'directory');
    return legacy[key];
  });
  assert.deepEqual(selected.records, []);
  assert.equal(selected.embed, false);
  service.userState = async () => ({
    history: [],
    preferences: { autoSave: true, embedMetadata: true },
    generation: {},
  });
  assert.equal((await initializeUserState(service, async () => undefined)).embed, true);
  assert.equal(selected.saved.prompt, 'disk prompt');
  assert.equal(calls.length, 0);
});
