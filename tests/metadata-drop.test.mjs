import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSettingsMetadata } from '../webui/src/metadata-drop.ts';
import { referenceKind, pastedMedia } from '../webui/src/clipboard.ts';
import { embedPng, readPng } from '../shared/png-metadata.mjs';
import { buildRequest, promptContext } from '../webui/src/request.mjs';
import { submissionParams } from '../webui/src/generation.mjs';
import { autoPrompt } from '../launcher/llm.mjs';
import { fileURLToPath } from 'node:url';
import { embedMetadata } from '../shared/mp4-metadata.mjs';
import { mp4, metadataJob } from './fixtures/mp4.mjs';

test('META MP4 remains an unchanged video reference, including clipboard imports', async () => {
  const file = new File([await embedMetadata(mp4(), metadataJob)], 'reference.mp4', {
    type: 'video/mp4',
  });
  assert.equal(referenceKind(file), 'video');
  const files = pastedMedia({ files: [file], items: [] });
  assert.equal(files[0], file);
  assert.deepEqual(await files[0].arrayBuffer(), await file.arrayBuffer());
  const restored = await readSettingsMetadata(file);
  assert.equal(restored.prompt, metadataJob.prompt);
  assert.equal(restored.params.seed, metadataJob.params.seed);
  assert.deepEqual(restored.preset.extraFlags, []);
  assert.notEqual(restored.preset.name, metadataJob.preset.name);
  assert.deepEqual(metadataJob.preset.extraFlags, ['--vram-budget', '12gb']);
});

test('settings drop ignores non-MP4 and untagged video; corrupt META reports an error', async () => {
  assert.equal(
    await readSettingsMetadata(new File(['picture'], 'image.png', { type: 'image/png' })),
    null,
  );
  assert.equal(await readSettingsMetadata(new File([mp4()], 'plain.mp4')), null);
  await assert.rejects(readSettingsMetadata(new File(['invalid'], 'broken.mp4')), /MP4/);
});

const png = new Blob(
  [
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  ],
  { type: 'image/png' },
);
const pic = {
  ...metadataJob,
  params: {
    ...metadataJob.params,
    mode: 'Image',
    size: '2048x2048',
    frames: 1,
    audio: 'none',
    cfg: 1,
    sampler: 'euler',
    advanced: {},
  },
  preset: { ...metadataJob.preset, type: 'image', imageVae: 'picture.safetensors' },
  draft: { original: '猫', output: metadataJob.prompt, useLlm: true },
};
test('PNG round trip includes only generation data and a connected ComfyUI image workflow', async () => {
  assert.equal(await readPng(png), null);
  const tagged = await embedPng(png, pic);
  const file = new File([tagged], 'test.png', { type: 'image/png' });
  assert.equal(await readSettingsMetadata(file), null);
  const restored = await readSettingsMetadata(file, true);
  assert.equal(restored.prompt, pic.prompt);
  assert.equal(restored.draft.original, '猫');
  assert.equal(restored.preset.imageVae, 'picture.safetensors');
  assert.deepEqual(restored.preset.extraFlags, []);
  const data = Buffer.from(await tagged.arrayBuffer());
  assert.ok(data.indexOf('workflow') < data.indexOf('IDAT'));
  const text = {};
  for (let i = 8; i < data.length; i += 12 + data.readUInt32BE(i)) {
    if (data.toString('ascii', i + 4, i + 8) !== 'tEXt') continue;
    const [k, v] = data.toString('utf8', i + 8, i + 8 + data.readUInt32BE(i)).split('\0');
    text[k] = JSON.parse(v);
  }
  assert.ok(!JSON.stringify(text).includes('vram-budget'));
  const nodes = text.workflow.nodes;
  const pos = nodes.find((n) => n.type === 'MiniMaxH3ImageConditioning');
  assert.deepEqual(pos.widgets_values, [pic.prompt, 2048, 2048]);
  assert.ok(text.prompt[pos.id].inputs['images.image_0']);
  assert.ok(nodes.some((n) => n.type === 'SaveImage'));
  assert.ok(!nodes.some((n) => n.type === 'CreateVideo'));
  assert.equal(nodes.find((n) => n.type === 'SamplerCustom').widgets_values[1], 42);
  const again = await embedPng(tagged, { ...pic, draft: undefined, prompt: 'changed' });
  assert.equal((await readPng(again)).prompt, 'changed');
  data[data.indexOf('telaWebUI') + 12] ^= 1;
  await assert.rejects(readPng(new Blob([data])), /CRC/);
});
test('image Auto leaves PDD to tela; steps, custom knots and image LLM context are independent', async () => {
  const params = submissionParams(pic.params, { steps: 4 });
  const request = (p) => buildRequest('a', p, []);
  assert.equal(request(params).steps, undefined);
  assert.equal(request(params).audio, undefined);
  assert.equal(request(params).frames, undefined);
  assert.equal(request({ ...params, steps: 9 }).steps, 9);
  assert.equal(request({ ...params, steps: 9, advanced: { knots: '1,0.5,0' } }).steps, undefined);
  const context = promptContext(params, pic.refs);
  const system = await autoPrompt(fileURLToPath(new URL('../', import.meta.url)), context);
  assert.match(system, /2048 × 2048/);
  assert.match(system, /<Picture 1>/);
});
