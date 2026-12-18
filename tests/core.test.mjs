import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  bare,
  validatePreset,
  validateConfig,
  commandFor,
  createModelCatalog,
  listFiles,
  prepareModelView,
} from '../launcher/core.mjs';
import {
  advancedKeys,
  buildRequest,
  matchRefs,
  numbered,
  refWarnings,
  requestPreview,
} from '../webui/src/request.mjs';

const preset = {
  name: 'test',
  label: 'Test',
  checkpoint: 'model.safetensors',
  quant: { dit: 'int8' },
  loras: [],
  textEncoder: '',
  platoKey: '',
  spark: true,
  extraFlags: [],
  defaults: {},
};
test('preset validation rejects traversal, CLI binding overrides and invalid quant', () => {
  for (const name of ['../x', 'a/b', 'a\\b', 'C:a', '..', 'x\u0000'])
    assert.throws(() => bare(name));
  assert.throws(() => validatePreset({ ...preset, extraFlags: ['--listen=0.0.0.0:1234'] }));
  assert.throws(() => validatePreset({ ...preset, quant: { dit: 'bad' } }));
  assert.throws(() => validatePreset({ ...preset, videoVae: '../outside.safetensors' }));
  assert.throws(() => validatePreset({ ...preset, audioVae: 'C:\\outside.safetensors' }));
  assert.throws(
    () =>
      validatePreset({
        ...preset,
        videoVae: 'video.safetensors',
        extraFlags: ['--video-vae-decode', 'other.safetensors'],
      }),
    /extraFlags/,
  );
  assert.throws(
    () => validatePreset({ ...preset, extraFlags: ['--video-vae', 'legacy.safetensors'] }),
    /extraFlags/,
  );
  assert.throws(() =>
    validatePreset({ ...preset, loras: [{ file: 'l.safetensors', strength: NaN }] }),
  );
  assert.deepEqual(validatePreset(preset), {
    ...preset,
    quant: { dit: 'int8', text: 'auto', 'vae-video-dec': 'auto' },
  });
});
test('enabled references are numbered independently in display order', () => {
  const refs = [
    { id: '1', kind: 'picture', enabled: true },
    { id: '2', kind: 'video', enabled: true },
    { id: '3', kind: 'picture', enabled: false },
    { id: '4', kind: 'picture', enabled: true },
  ];
  assert.deepEqual(
    numbered(refs).map((r) => r.token),
    ['<Picture 1>', '<Video 1>', '', '<Picture 2>'],
  );
  assert.equal(refWarnings('<Picture 3>', refs).length, 1);
  assert.equal(refWarnings('scene', refs).length, 1);
});
test('request allowlist rejects seed zero and keeps server-only settings out', () => {
  const p = {
    model: '',
    size: '736x1024',
    frames: 124,
    seed: 1,
    audio: 'generate',
    advanced: { shift: '3' },
    spark: false,
  };
  assert.throws(() => buildRequest('scene', { ...p, seed: 0 }, []), /乱数/);
  assert.deepEqual(buildRequest('scene', p, ['data:x']), {
    prompt: 'scene',
    size: '736x1024',
    frames: 124,
    seed: 1,
    audio: 'generate',
    refs: ['data:x'],
    options: ['spark=off', 'shift=3'],
  });
  assert.throws(() => buildRequest('scene', { ...p, advanced: { lora: 'bad' } }, []));
  for (const key of ['latent-upscaler', 'controlnet'])
    assert.throws(
      () => buildRequest('scene', { ...p, advanced: { [key]: 'example' } }, []),
      /未対応の詳細パラメータ/,
    );
  assert.throws(() => buildRequest('scene', { ...p, size: '735x1024' }, []));
});

test('advanced option names match tela definitions, including underscore aliases', async (t) => {
  let native;
  try {
    native = (
      await Promise.all(
        [
          '../tela/native/src/engine/options.cpp',
          '../tela/native/src/models/h3/options.cpp',
          '../tela/native/apps/tela/render_spec.cpp',
        ].map((file) =>
          fs.readFile(
            process.env.TELA_TEST_SOURCE
              ? path.join(process.env.TELA_TEST_SOURCE, file.slice('../tela/'.length))
              : new URL(file, import.meta.url),
            'utf8',
          ),
        ),
      )
    ).join('\n');
  } catch (error) {
    if (error.code === 'ENOENT') {
      t.skip('Optional upstream source is not installed');
      return;
    }
    throw error;
  }
  assert.equal(new Set(advancedKeys).size, advancedKeys.length);
  for (const key of advancedKeys)
    assert.ok(native.includes(`"${key.replaceAll('_', '-')}"`), `Unknown tela option: ${key}`);
});

test('sent request preview preserves actual values and options without persisting reference data', () => {
  const payload = buildRequest(
    'data:text/plain,keep this prompt',
    {
      model: 'model.safetensors',
      size: '736x1024',
      frames: 124,
      seed: 1,
      audio: 'generate',
      steps: 6,
      cfg: 1.5,
      sampler: 'lcm',
      promptNeg: 'negative',
      advanced: { shift: '3' },
    },
    ['data:image/png;base64,PRIVATE_IMAGE_BYTES', 'data:video/mp4;base64,PRIVATE_VIDEO_BYTES'],
  );
  const snapshot = requestPreview(payload);
  assert.deepEqual({ ...snapshot, refs: payload.refs }, payload);
  assert.equal(snapshot.seed, 1);
  assert.equal(snapshot.prompt_neg, 'negative');
  assert.equal(snapshot.prompt, 'data:text/plain,keep this prompt');
  assert.match(snapshot.refs[0], /^data:image\/png;base64,/);
  assert.ok(!JSON.stringify(snapshot).includes('PRIVATE_'));
  payload.options.push('spark=off');
  assert.deepEqual(snapshot.options, ['shift=3']);
  assert.deepEqual(requestPreview({ ...payload, refs: [] }).refs, []);
});

test('launcher protects startup configuration even for directly submitted presets', () => {
  for (const flag of [
    '--allow-local-paths',
    '--allow_legacy_render=on',
    '--api-key-file=x',
    '--work-dir',
    '--cors-origin',
    '--max-queue=900',
    '--preset=test',
    '--reset',
  ]) {
    assert.throws(() => validatePreset({ ...preset, extraFlags: [flag] }), /extraFlags/);
  }
});
test('replaying references preserves snapshot order and detects missing files', () => {
  const current = [
    {
      id: 'new-b',
      name: 'b.png',
      kind: 'picture',
      enabled: false,
      file: { size: 10, lastModified: 2 },
    },
    {
      id: 'new-a',
      name: 'a.png',
      kind: 'picture',
      enabled: true,
      file: { size: 20, lastModified: 3 },
    },
  ];
  const meta = [
    { id: 'old-a', name: 'a.png', kind: 'picture', enabled: false, bytes: 20, lastModified: 3 },
    { id: 'old-b', name: 'b.png', kind: 'picture', enabled: true, bytes: 10, lastModified: 2 },
    { id: 'missing', name: 'c.png', kind: 'picture', enabled: true },
  ];
  const matches = matchRefs(meta, current);
  assert.equal(matches[0].name, 'a.png');
  assert.equal(matches[0].enabled, false);
  assert.equal(matches[1].enabled, true);
  assert.equal(matches[2], null);
});
test('50 LoRAs and shared VAE paths scan once across job phases, refresh on expiry and changes', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-index-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, '共通 models');
  const nested = path.join(dir, 'nested');
  await fs.mkdir(nested, { recursive: true });
  const loras = Array.from({ length: 50 }, (_, i) => ({ file: i + '.safetensors', strength: 0.5 }));
  const p = { ...preset, loras, videoVae: 'video.safetensors', audioVae: 'audio.safetensors' };
  for (const name of [p.checkpoint, p.videoVae, p.audioVae, ...loras.map((l) => l.file)])
    await fs.writeFile(path.join(dir, name), '');
  const config = {
    comfyModels: root,
    telaPath: 'tela.exe',
    telaPort: 8765,
    folderSources: { diffusion_models: '共通 models', vae: '共通 models', loras: '共通 models' },
  };
  let clock = 0;
  const catalog = createModelCatalog(() => clock);
  const reads = t.mock.method(fs, 'opendir');
  const run = () => commandFor(config, root, p, undefined, catalog);
  const commands = await Promise.all([run(), run()]);
  assert.deepEqual(commands[0], await run());
  assert.equal(commands[0].env.TELA_OFFLINE, '1');
  const adapters = commands[0].argv.flatMap((arg, i, args) =>
    arg === '--lora' ? [args[i + 1]] : [],
  );
  assert.equal(adapters[0], 'none');
  assert.equal(adapters.slice(1).length, 50);
  assert.equal(reads.mock.callCount(), 2);
  clock += 3001;
  await run();
  assert.equal(reads.mock.callCount(), 4);
  await fs.writeFile(path.join(nested, p.checkpoint), '');
  await fs.utimes(nested, 100, 100);
  await assert.rejects(run(), /同名/);
  assert.equal(reads.mock.callCount(), 6);
  await fs.unlink(path.join(nested, p.checkpoint));
  await fs.unlink(path.join(dir, p.videoVae));
  await assert.rejects(run(), /見つかりません|ENOENT/);
});
test('model resolver reads nested external files without copying and rejects ambiguous names', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-webui-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'external', 'DiffusionModels', 'minimax'), { recursive: true });
  await fs.writeFile(
    path.join(root, 'external', 'DiffusionModels', 'minimax', 'model.safetensors'),
    'stub',
  );
  const config = {
    telaPath: 'tela.exe',
    webPort: 5174,
    telaPort: 8765,
    comfyModels: path.join(root, 'external'),
    telaModels: 'user/data',
    defaultPreset: 'test',
    readyTimeoutMs: 1000,
    folderSources: { diffusion_models: 'DiffusionModels/minimax' },
  };
  const normalized = validateConfig(config, root);
  assert.equal('telaModels' in normalized, false);
  await fs.mkdir(path.join(root, 'user/data/diffusion_models'), { recursive: true });
  await fs.writeFile(path.join(root, 'user/data/diffusion_models/model.safetensors'), 'old');
  await prepareModelView(config, root);
  const cmd = await commandFor(config, root, preset);
  assert.equal(cmd.env.TELA_MODELS, config.comfyModels);
  assert.equal(
    cmd.argv[cmd.argv.indexOf('--checkpoint') + 1],
    path.join(config.comfyModels, 'DiffusionModels', 'minimax', 'model.safetensors'),
  );
  assert.equal(
    await fs.readFile(
      path.join(cmd.env.COMFYUI_MODELS, 'diffusion_models', 'model.safetensors'),
      'utf8',
    ),
    'stub',
  );
  assert.equal((await listFiles(config, root, 'diffusion_models')).length, 1);
  await assert.rejects(listFiles(config, root, '../'));
  assert.throws(() => validateConfig({ ...config, folderSources: { loras: '../outside' } }, root));
  await fs.mkdir(path.join(config.comfyModels, 'DiffusionModels', 'minimax', 'other'));
  await fs.writeFile(
    path.join(config.comfyModels, 'DiffusionModels', 'minimax', 'other', 'model.safetensors'),
    'other',
  );
  await assert.rejects(commandFor(config, root, preset), /同名/);
});

test('tela generation flag allowlist checks both forms and rejects unpaired and managed flags', () => {
  for (const extraFlags of [
    ['--shift', '12/3', '--knots=1,0.5,0', '--vram-budget', 'auto'],
    ['--cfg=0', '--steps', '4', '--sampler', 'lcm'],
  ])
    assert.deepEqual(validatePreset({ ...preset, extraFlags }).extraFlags, extraFlags);
  for (const extraFlags of [
    ['--other'],
    ['--vram-budget', '--listen'],
    ['--cfg'],
    ['--shift=--api-key'],
    ['--steps', '4', '--work-dir=tmp'],
  ])
    assert.throws(() => validatePreset({ ...preset, extraFlags }), /extraFlags/);
});
