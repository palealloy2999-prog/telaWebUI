import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { detectQuant, readModelQuant } from '../launcher/model-format.mjs';
import { commandFor } from '../launcher/core.mjs';

function nvfp4(base) {
  return {
    [`${base}.weight`]: { dtype: 'U8' },
    [`${base}.weight_scale`]: { dtype: 'F8_E4M3' },
    [`${base}.weight_scale_2`]: { dtype: 'F32' },
  };
}
async function writeHeader(file, header) {
  const json = Buffer.from(JSON.stringify(header));
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(json.length));
  await fs.writeFile(file, Buffer.concat([size, json]));
}
test('model precision detection uses tensor structure, including both Qwen key prefixes', () => {
  for (const prefix of ['model.language_model.', 'model.']) {
    assert.equal(detectQuant(nvfp4(prefix + 'layers.0.self_attn.q_proj'), 'text'), 'nvfp4');
    assert.equal(
      detectQuant({ [prefix + 'layers.0.self_attn.q_proj.weight']: { dtype: 'I8' } }, 'text'),
      'int8',
    );
    assert.equal(
      detectQuant({ [prefix + 'layers.0.self_attn.q_proj.weight']: { dtype: 'BF16' } }, 'text'),
      'bf16',
    );
  }
  for (const prefix of ['model.diffusion_model.', '']) {
    const base = prefix + 'blocks.0.attn.qkv_proj';
    assert.equal(detectQuant(nvfp4(base), 'dit'), 'nvfp4');
    assert.equal(detectQuant({ [base + '.q_weight']: { dtype: 'U8' } }, 'dit'), 'w4a8');
    assert.equal(detectQuant({ [base + '.weight']: { dtype: 'I8' } }, 'dit'), 'int8');
    assert.equal(detectQuant({ [base + '.weight']: { dtype: 'BF16' } }, 'dit'), 'bf16');
  }
  assert.equal(detectQuant({ 'unrelated.weight': { dtype: 'I8' } }, 'dit'), null);
});
test('automatic quant follows model headers; explicit settings always take precedence', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-model-format-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'models', 'diffusion_models'), { recursive: true });
  await fs.mkdir(path.join(root, 'models', 'text_encoders'));
  const checkpoint = path.join(root, 'models', 'diffusion_models', 'misleading_nvfp4.safetensors');
  const text = path.join(root, 'models', 'text_encoders', 'misleading_int8.safetensors');
  await writeHeader(checkpoint, { 'blocks.0.attn.qkv_proj.weight': { dtype: 'I8' } });
  await writeHeader(text, nvfp4('model.layers.0.self_attn.q_proj'));
  const config = {
    telaPath: 'tela.exe',
    telaPort: 8765,
    comfyModels: path.join(root, 'models'),
    telaModels: 'user/data',
    folderSources: {},
  };
  const preset = {
    name: 'test',
    label: 'Test',
    checkpoint: path.basename(checkpoint),
    textEncoder: path.basename(text),
    platoKey: '',
    quant: {},
    loras: [],
    spark: true,
    extraFlags: [],
    defaults: {},
  };
  const auto = await commandFor(config, root, preset);
  assert.ok(auto.argv.includes('dit=int8'));
  assert.ok(auto.argv.includes('text=nvfp4'));
  assert.ok(!auto.argv.some((arg) => arg.startsWith('vae-video-dec=')));
  assert.ok(!auto.argv.includes('--video-vae'));
  assert.ok(!auto.argv.includes('--audio-vae'));
  await fs.mkdir(path.join(config.comfyModels, 'vae'));
  const videoVae = path.join(config.comfyModels, 'vae', 'video.safetensors');
  const audioVae = path.join(config.comfyModels, 'vae', 'audio.safetensors');
  await fs.writeFile(videoVae, 'fixture VAE');
  await fs.writeFile(audioVae, 'fixture VAE');
  const withVae = await commandFor(config, root, {
    ...preset,
    videoVae: path.basename(videoVae),
    audioVae: path.basename(audioVae),
    quant: { 'vae-video-dec': 'int8:bf16' },
  });
  for (const flag of ['--video-vae', '--video-vae-decode'])
    assert.equal(withVae.argv[withVae.argv.indexOf(flag) + 1], videoVae);
  assert.equal(withVae.argv[withVae.argv.indexOf('--audio-vae') + 1], audioVae);
  assert.ok(withVae.argv.includes('vae-video-dec=int8:bf16'));
  const enc = path.basename(videoVae);
  const dec = path.basename(audioVae);
  for (const encoder of ['', enc]) {
    for (const decoder of ['', dec]) {
      const { argv } = await commandFor(config, root, {
        ...preset,
        videoVae: '',
        videoVaeSplit: { encoder, decoder },
      });
      for (const [flag, file] of [
        ['--video-vae', encoder],
        ['--video-vae-decode', decoder],
      ]) {
        assert.equal(argv.filter((arg) => arg === flag).length, file ? 1 : 0);
        if (file)
          assert.equal(argv[argv.indexOf(flag) + 1], path.join(config.comfyModels, 'vae', file));
      }
    }
  }
  await assert.rejects(
    commandFor(config, root, {
      ...preset,
      videoVae: enc,
      videoVaeSplit: { encoder: enc, decoder: dec },
    }),
  );
  await assert.rejects(
    commandFor(config, root, { ...preset, videoVaeSplit: { encoder: '', decoder: '../bad' } }),
  );
  await assert.rejects(
    commandFor(config, root, { ...preset, audioVae: 'missing.safetensors' }),
    /モデルが見つかりません/,
  );
  // Even a deliberately incompatible manual selection is retained, without inspecting file format.
  await fs.writeFile(text, 'not a safetensors header');
  const manual = await commandFor(config, root, {
    ...preset,
    quant: { dit: 'bf16', text: 'int8', 'vae-video-dec': 'int4' },
  });
  for (const value of ['dit=bf16', 'text=int8', 'vae-video-dec=int4'])
    assert.ok(manual.argv.includes(value));
  await assert.rejects(commandFor(config, root, preset), /ヘッダー/);
  await fs.writeFile(text, Buffer.alloc(8, 255));
  await assert.rejects(readModelQuant(text, 'text'), /ヘッダー長/);
});
