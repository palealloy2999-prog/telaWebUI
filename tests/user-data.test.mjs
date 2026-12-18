import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Readable } from 'node:stream';
import {
  initializeUserData,
  restoreBundledPresets,
  storeReference,
  referenceFile,
  saveGeneration,
  readUserJson,
} from '../launcher/user-data.mjs';
import { createHistory } from '../launcher/history.mjs';
import { clearUnusedReferences } from '../launcher/reference-cleanup.mjs';
import { retainJobs, historyLimits } from '../shared/history.mjs';
import { initializeUserState } from '../webui/src/user-state.mjs';
import {
  tr,
  locale,
  setLocale,
  subscribeLocale,
  helpText,
  languages,
  registerCatalogs,
} from '../webui/src/i18n.mjs';
import { advancedKeys } from '../webui/src/request.mjs';
import { generationStage } from '../webui/src/generation.mjs';
import ja from '../webui/src/locales/ja.json' with { type: 'json' };
import en from '../webui/src/locales/en.json' with { type: 'json' };
import cn from '../webui/src/locales/zh-CN.json' with { type: 'json' };
import tw from '../webui/src/locales/zh-TW.json' with { type: 'json' };

test('language catalogs match and live labels, help and progress switch together', (t) => {
  registerCatalogs([
    en,
    ja,
    cn,
    tw,
    { locale: 'fr', name: 'Français', text: { settings: 'Paramètres' }, help: {} },
  ]);
  assert.deepEqual(languages(), [
    { locale: 'ja', name: '日本語' },
    { locale: 'en', name: 'English' },
    { locale: 'zh-CN', name: '简体中文' },
    { locale: 'zh-TW', name: '繁體中文' },
    { locale: 'fr', name: 'Français' },
  ]);
  const slots = (text) => (text.match(/\{\d+\}/g) || []).sort();
  for (const catalog of [en, cn, tw]) {
    for (const group of ['text', 'help']) {
      assert.deepEqual(Object.keys(ja[group]).sort(), Object.keys(catalog[group]).sort());
      for (const [key, original] of Object.entries(ja[group])) {
        const value = catalog[group][key];
        assert.deepEqual(slots(original), slots(value), catalog.locale + '.' + key);
        assert.ok(original.trim() && value.trim());
      }
    }
  }
  const changes = [];
  const unsubscribe = subscribeLocale(() => changes.push(locale()));
  t.after(() => {
    unsubscribe();
    registerCatalogs([]);
    setLocale('ja');
  });
  assert.equal(tr('settings'), '設定');
  setLocale('en');
  assert.equal(tr('settings'), 'Settings');
  assert.equal(tr('removeFile', 'sample.mp4'), 'Remove sample.mp4');
  for (const key of advancedKeys) assert.ok(helpText(key), key);
  assert.equal(generationStage(48, 6), 'Sampling Step 3 / 6');
  setLocale('zh-CN');
  assert.equal(tr('save'), '保存');
  assert.match(helpText('output'), /文件夹/);
  setLocale('zh-TW');
  assert.equal(tr('save'), '儲存');
  assert.match(helpText('output'), /資料夾/);
  setLocale('fr');
  assert.equal(tr('settings'), 'Paramètres');
  assert.equal(helpText('mode'), ja.help.mode);
  assert.equal(tr('save'), ja.text.save);
  setLocale('missing');
  assert.equal(tr('settings'), '設定');
  assert.deepEqual(changes, ['en', 'zh-CN', 'zh-TW', 'fr', 'ja']);
});
import { buildRequest } from '../webui/src/request.mjs';
import { scheduledParams } from '../webui/src/generation.mjs';
import { commandFor, prepareModelView, validateConfig } from '../launcher/core.mjs';

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-user-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
test('a new installation uses a portable model root for both reads and writes', async (t) => {
  const root = await temporary(t);
  await fs.mkdir(path.join(root, 'defaults'), { recursive: true });
  await fs.copyFile(
    new URL('../defaults/launcher.config.example.json', import.meta.url),
    path.join(root, 'defaults', 'launcher.config.example.json'),
  );
  await fs.cp(
    new URL('../defaults/presets/', import.meta.url),
    path.join(root, 'defaults', 'presets'),
    { recursive: true },
  );
  const { configFile, presetsDir } = await initializeUserData(root);
  const config = validateConfig(JSON.parse(await fs.readFile(configFile, 'utf8')), root);
  assert.equal(config.comfyModels, path.join(root, 'user', 'tela-data', 'models'));
  assert.equal(
    JSON.parse(await fs.readFile(configFile, 'utf8')).comfyModels,
    'user/tela-data/models',
  );
  assert.equal(
    validateConfig({ ...config, comfyModels: '' }, root).comfyModels,
    config.comfyModels,
  );
  assert.equal('telaModels' in config, false);
  await assert.rejects(fs.access(path.join(root, 'Models')));
  assert.deepEqual(config.folderSources, {});
  for (const folder of [
    'diffusion_models',
    'text_encoders',
    'vae',
    'loras',
    'plato_keys',
    'llm',
    'refmods',
  ])
    assert.ok((await fs.stat(path.join(config.comfyModels, folder))).isDirectory());
  assert.equal(
    validateConfig({ ...config, comfyModels: 'Models' }, root).comfyModels,
    path.join(root, 'Models'),
  );
  assert.equal(config.defaultPreset, 'ref2va-int8');
  const readPreset = async (name) =>
    JSON.parse(await fs.readFile(path.join(presetsDir, name + '.json'), 'utf8'));
  const preset = await readPreset(config.defaultPreset);
  assert.equal(preset.checkpoint, 'Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors');
  const header = Buffer.from(
    JSON.stringify({
      'blocks.0.attn.qkv_proj.weight': { dtype: 'I8', shape: [1], data_offsets: [0, 1] },
    }),
  );
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(header.length));
  const checkpoint = path.join(config.comfyModels, 'diffusion_models', preset.checkpoint);
  await fs.writeFile(checkpoint, Buffer.concat([size, header, Buffer.from([0])]));
  for (const [name, steps, cfg, sampler, lora, shift] of [
    ['ref2va-int8', 6, 1, 'lcm', 'pika_h3_flex_ref2va_v1_bf16.safetensors', null],
    ['ref2va-anyflow2', 4, 1, 'euler', 'anyflow2_h3_ref2va_33b_4step_bf16.safetensors', '12/3'],
    ['ref2va-base', 32, 5, 'euler', null, '6/3'],
  ]) {
    const p = await readPreset(name);
    assert.equal(p.name, name);
    assert.equal(
      p.checkpoint,
      lora ? preset.checkpoint : 'minimax_h3_ref2va_pruned_int8_convrot.safetensors',
    );
    if (!lora)
      await fs.copyFile(
        checkpoint,
        path.join(config.comfyModels, 'diffusion_models', p.checkpoint),
      );
    else await fs.writeFile(path.join(config.comfyModels, 'loras', lora), '');
    const { argv } = await commandFor(config, root, p);
    const adapters = argv.flatMap((arg, i) => (arg === '--lora' ? [argv[i + 1]] : []));
    assert.equal(adapters[0], 'none');
    assert.equal(adapters.length, lora ? 2 : 1);
    if (lora) assert.ok(adapters[1].endsWith(lora + (shift ? ':1:fold' : ':1')));
    assert.equal(argv.includes('--shift'), !!shift);
    if (shift) assert.equal(argv[argv.indexOf('--shift') + 1], shift);
    const params = { ...p.defaults, size: '1024x576', frames: 124, seed: 1, advanced: {} };
    const body = buildRequest('scene', params, [], [], p);
    assert.equal(body.cfg, cfg);
    assert.equal(body.sampler, sampler);
    assert.equal(scheduledParams(params, p).steps, steps);
    assert.equal(body.steps, shift ? steps : undefined);
    assert.deepEqual(
      body.options,
      shift ? [] : ['knots=1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0'],
    );
  }
  const command = await commandFor(config, root, preset);
  assert.equal(command.env.TELA_MODELS, config.comfyModels);
  assert.equal(command.argv[command.argv.indexOf('--checkpoint') + 1], checkpoint);
  await fs.writeFile(
    path.join(presetsDir, preset.name + '.json'),
    JSON.stringify({ ...preset, label: 'Personal' }),
  );
  await initializeUserData(root);
  assert.equal((await readPreset(preset.name)).label, 'Personal');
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
  const modelRoot = await temporary(t);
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
  assert.equal('telaModels' in config, false);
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
  await assert.rejects(
    saveGeneration(user, {
      ...saved,
      prompt: 'wrong slot',
      params: { mode: 'Image', frames: 124 },
    }),
    /生成モード/,
  );
  assert.equal((await readUserJson(user, 'generation.json')).prompt, 'private prompt');
  assert.equal((await readUserJson(user, 'generation.json')).draft.original, '元の入力');
  await assert.rejects(referenceFile(user, '../secret'), /ID/);
  await assert.rejects(storeReference(user, Readable.from(['too large']), 2), /256MiB/);
  assert.equal((await fs.readdir(path.join(user, 'references'))).length, 1);
});
test('mixed history migrates into independent capped lists; active and saving jobs never consume slots', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-history-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const mixed = Array.from({ length: 20 }, (_, index) => ({
    localId: String(index),
    createdAt: index,
    status: index === 19 ? 'failed' : 'completed',
    preset: { type: index % 2 ? 'image' : 'video' },
  }));
  await fs.writeFile(path.join(dir, 'history.json'), JSON.stringify(mixed));
  const h = await createHistory(dir, { list: () => [], retain() {} }, { retain() {} });
  assert.equal(h.list().length, 10);
  const ids = async (file) => (await readUserJson(dir, file)).map((j) => j.localId);
  assert.deepEqual(await ids('history.json'), ['18', '16', '14', '12', '10']);
  assert.deepEqual(await ids('image-history.json'), ['17', '15', '13', '11', '9']);
  await h.write(undefined, { video: 0, image: 2 });
  await h.write(undefined, { video: 8, image: 8 });
  assert.deepEqual(await ids('history.json'), []);
  assert.deepEqual(await ids('image-history.json'), ['17', '15']);
  const current = [
    { status: 'completed', finishing: true },
    { status: 'queued' },
    { status: 'in_progress' },
    mixed[18],
    mixed[16],
  ];
  assert.deepEqual(retainJobs(current, { video: 1, image: 0 }, true), current.slice(0, 4));
  assert.deepEqual(retainJobs(current, { video: 1, image: 0 }), [mixed[18]]);
  for (const video of [-1, 1.5, '3', null]) assert.throws(() => historyLimits({ video, image: 0 }));
});

test('video drafts with stale Image mode restore as T2VA without replacing the image draft', async () => {
  const generation = { params: { mode: 'Image', frames: 124 }, preset: { name: 'video' } };
  const image = { params: { mode: 'Image', frames: 1 }, preset: { type: 'image' } };
  const state = { generation, imageGeneration: image, history: [], preferences: {} };
  const load = () =>
    initializeUserState(
      { userState: async () => state, loadGeneration: async (v) => v },
      async () => undefined,
    );
  const result = await load();
  assert.deepEqual(result.saved.params, { mode: 'T2VA', frames: 124 });
  assert.equal(generation.params.mode, 'Image');
  assert.equal(result.imageGeneration.params.mode, 'Image');
  state.generation = image;
  delete state.imageGeneration;
  const migrated = await load();
  assert.equal(migrated.saved, undefined);
  assert.equal(migrated.imageGeneration.preset, image.preset);
});

test('mixed video resolution is recovered from completed video history only', async () => {
  const generation = {
    params: {
      mode: 'T2VA',
      frames: 124,
      size: '2016x2016',
      aspectRatio: '1:1',
      megapixels: 4,
      seed: 11,
      cfg: 2,
    },
  };
  const imageGeneration = {
    params: {
      mode: 'Image',
      size: '2016x2016',
      megapixels: 4,
      durationS: 5,
      guideMegapixels: 1,
      upscale: { scale: 2 },
      advanced: { shift: '3', pins: '0' },
    },
  };
  const history = [
    { status: 'failed', createdAt: 4, params: generation.params },
    {
      status: 'completed',
      createdAt: 3,
      preset: { type: 'image' },
      params: imageGeneration.params,
    },
    {
      status: 'completed',
      createdAt: 2,
      params: { mode: 'Ref2VA', aspectRatio: '5:8', megapixels: 0.6, seed: 1 },
    },
  ];
  const result = await initializeUserState(
    {
      userState: async () => ({ generation, imageGeneration, history, preferences: {} }),
      loadGeneration: async (v) => v,
    },
    async () => undefined,
  );
  assert.deepEqual(result.saved.params, {
    ...generation.params,
    aspectRatio: '5:8',
    megapixels: 0.6,
    size: '608x992',
  });
  assert.deepEqual(result.imageGeneration.params, {
    mode: 'Image',
    size: '2016x2016',
    megapixels: 4,
    frames: 1,
    audio: 'none',
    advanced: { shift: '3' },
  });
  assert.equal(generation.params.megapixels, 4);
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
  assert.equal(imported.language, 'ja');
  assert.equal(imported.auto, false);
  assert.equal(imported.embed, true);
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
    preferences: { autoSave: true, embedMetadata: true, language: 'en' },
    generation: {},
  });
  assert.equal((await initializeUserState(service, async () => undefined)).embed, true);
  assert.equal((await initializeUserState(service, async () => undefined)).language, 'en');
  assert.equal(selected.saved.prompt, 'disk prompt');
  assert.equal(calls.length, 0);
});

test('references reject a substituted directory junction for reading and writing', async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-refs-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const user = path.join(base, 'user');
  await fs.mkdir(user);
  const key = 'a'.repeat(64);
  await fs.writeFile(path.join(base, key + '.bin'), 'dummy');
  await fs.symlink(base, path.join(user, 'references'), 'junction');
  await assert.rejects(referenceFile(user, key), /拒否/);
  await assert.rejects(storeReference(user, Readable.from(['new'])), /拒否/);
});
test('explicit cleanup protects both inputs, backups, retained history, recent files and unrelated paths', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-refs-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'references');
  const keys = [];
  for (let i = 1; i <= 7; i++) {
    const { storageKey } = await storeReference(root, Readable.from([Buffer.alloc(i)]));
    keys.push(storageKey);
    if (i < 7) await fs.utimes(await referenceFile(root, storageKey), 100, 100);
  }
  for (const [i, name] of [
    'generation',
    'image-generation',
    'legacy-image-' + 'a'.repeat(64),
  ].entries())
    await fs.writeFile(
      path.join(root, name + '.json'),
      JSON.stringify({ refs: [{ storageKey: keys[i] }] }),
    );
  await fs.writeFile(path.join(dir, 'keep.bin'), 'unrelated');
  const records = [{ refs: [{ storageKey: keys[3] }, { bytes: 5 }] }];
  assert.deepEqual(await clearUnusedReferences(root, records), { removed: 1 });
  assert.deepEqual(
    (await fs.readdir(dir)).sort(),
    [...keys.filter((_, i) => i !== 5).map((k) => k + '.bin'), 'keep.bin'].sort(),
  );
  await fs.writeFile(path.join(root, 'generation.json'), '{');
  await assert.rejects(clearUnusedReferences(root, []));
  await referenceFile(root, keys[3]);
});

test('completed migration ignores recreated legacy files and deleted presets but still repairs config', async (t) => {
  const root = await temporary(t);
  await fs.cp(new URL('../defaults/', import.meta.url), path.join(root, 'defaults'), {
    recursive: true,
  });
  const { userDir, presetsDir, configFile } = await initializeUserData(root);
  const marker = path.join(userDir, '.schema');
  assert.deepEqual(JSON.parse(await fs.readFile(marker, 'utf8')), { version: 1 });
  const image = path.join(presetsDir, 'minimax-h3-image-int8.json');
  await fs.unlink(image);
  await fs.mkdir(path.join(root, 'runtime', 'tmp'), { recursive: true });
  await fs.mkdir(path.join(root, 'presets'));
  await fs.writeFile(path.join(root, 'presets', 'old.json'), '{}');
  await fs.writeFile(path.join(root, 'launcher.config.json'), 'old');
  await fs.writeFile(configFile, 'broken');
  const logs = [];
  await initializeUserData(root, { log: (line) => logs.push(line) });
  assert.ok(logs.length);
  assert.equal(
    JSON.parse(await fs.readFile(configFile, 'utf8')).comfyModels,
    'user/tela-data/models',
  );
  await initializeUserData(root);
  assert.equal(await fs.readFile(path.join(root, 'launcher.config.json'), 'utf8'), 'old');
  await fs.access(path.join(root, 'runtime', 'tmp'));
  await fs.access(path.join(root, 'presets', 'old.json'));
  for (const target of [image, path.join(presetsDir, 'old.json'), path.join(userDir, 'legacy')])
    await assert.rejects(fs.access(target), { code: 'ENOENT' });
});

test('interrupted migration resumes the same displaced model directory without a second backup', async (t) => {
  const root = await temporary(t);
  const user = path.join(root, 'user');
  const id = '12345678-1234-4321-8765-123456789abc';
  const archive = path.join(user, 'legacy', 'tela-data-' + id);
  await fs.mkdir(path.join(archive, 'models'), { recursive: true });
  await fs.mkdir(path.join(user, 'tela-data'), { recursive: true });
  await fs.writeFile(
    path.join(user, 'launcher.config.json'),
    JSON.stringify({ comfyModels: 'runtime/tela-data/models' }),
  );
  const marker = path.join(user, '.schema');
  const pending = { version: 0, id, seedDefaults: false, runtime: ['tela-data', 'tmp'] };
  await fs.writeFile(marker, JSON.stringify(pending));
  await assert.rejects(initializeUserData(root), /tmp/);
  assert.deepEqual(JSON.parse(await fs.readFile(marker, 'utf8')), pending);
  await fs.mkdir(path.join(root, 'runtime', 'tmp'), { recursive: true });
  const { config } = await initializeUserData(root);
  assert.equal(path.resolve(root, config.comfyModels), path.join(archive, 'models'));
  assert.deepEqual(await fs.readdir(path.join(user, 'legacy')), ['tela-data-' + id]);
  assert.deepEqual(JSON.parse(await fs.readFile(marker, 'utf8')), { version: 1 });
});

test('unknown or invalid schema never triggers a legacy move', async (t) => {
  const root = await temporary(t);
  await fs.mkdir(path.join(root, 'user'));
  const marker = path.join(root, 'user', '.schema');
  const legacy = path.join(root, 'launcher.config.json');
  await fs.writeFile(legacy, '{}');
  for (const value of ['broken', '{"version":2}', '{"version":0}']) {
    await fs.writeFile(marker, value);
    await assert.rejects(initializeUserData(root), /schema/);
    assert.equal(await fs.readFile(marker, 'utf8'), value);
    await fs.access(legacy);
  }
});

test('directory failure is isolated from server history, preferences and other legacy reads', async () => {
  const history = Array.from({ length: 10 }, (_, i) => ({
    localId: String(i),
    status: 'completed',
    params: { mode: 'T2VA' },
  }));
  const state = {
    history,
    historyLimits: { video: 10, image: 5 },
    preferences: { autoSave: false, embedMetadata: false },
  };
  const result = await initializeUserState({ userState: async () => state }, async () => {
    throw Error('directory unavailable');
  });
  assert.equal(result.records.length, 10);
  assert.equal(result.limits.video, 10);
  assert.equal(result.embed, false);
  assert.equal(result.auto, false);
  assert.deepEqual(result.errors, ['directory unavailable']);
  const unavailable = await initializeUserState(
    {
      userState: async () => ({ history: null, preferences: null }),
      saveHistory: assert.fail,
      savePreferences: assert.fail,
    },
    async () => {
      throw Error('offline');
    },
  );
  assert.deepEqual(unavailable.errors, ['offline', 'offline', 'offline']);
});
test('schema recovers from a completed backup only and never replays moves', async (t) => {
  const root = await temporary(t);
  await fs.cp(new URL('../defaults/', import.meta.url), path.join(root, 'defaults'), {
    recursive: true,
  });
  const { userDir, presetsDir } = await initializeUserData(root);
  const marker = path.join(userDir, '.schema');
  await fs.writeFile(path.join(root, 'launcher.config.json'), 'old');
  await fs.writeFile(marker, 'invalid');
  await initializeUserData(root, { log: () => {} });
  assert.equal(
    (await fs.readdir(userDir)).filter((n) => n.startsWith('.schema.corrupt-')).length,
    1,
  );
  assert.equal(JSON.parse(await fs.readFile(marker, 'utf8')).version, 1);
  await fs.unlink(marker);
  await initializeUserData(root, { log: () => {} });
  assert.equal(await fs.readFile(path.join(root, 'launcher.config.json'), 'utf8'), 'old');
  await fs.writeFile(marker, '{"version":2}');
  await assert.rejects(initializeUserData(root), /schema/);
  const file = path.join(presetsDir, 'ref2va-int8.json');
  await fs.writeFile(file, 'private');
  const missing = path.join(presetsDir, 'minimax-h3-image-int8.json');
  await fs.unlink(missing);
  await restoreBundledPresets(root, presetsDir);
  assert.equal(await fs.readFile(file, 'utf8'), 'private');
  await fs.access(missing);
});
