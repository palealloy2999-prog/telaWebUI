import { test } from 'node:test';
import assert from 'node:assert/strict';
import { embedMetadata, readMetadata, generationMetadata } from '../shared/mp4-metadata.mjs';
import { mp4, box, metadataJob } from './fixtures/mp4.mjs';

test('legacy META flags are discarded without losing seed zero, prompts or model choices', async () => {
  const data = generationMetadata(metadataJob);
  assert(!JSON.stringify(data).includes('extraFlags'));
  const legacy = {
    ...data,
    embedDraft: true,
    draft: { original: data.prompt, output: 'previous output', useLlm: false },
    params: { ...data.params, seed: 0, promptNeg: 'negative' },
    preset: { ...data.preset, extraFlags: ['--allow-local-paths', '--work-dir=C:/private'] },
  };
  const video = await embedMetadata(mp4(), metadataJob);
  const header = new Uint8Array(await video.slice(mp4().size, mp4().size + 24).arrayBuffer());
  const json = new TextEncoder().encode(JSON.stringify(legacy));
  new DataView(header.buffer).setUint32(0, 24 + json.length);
  const restored = await readMetadata(new Blob([mp4(), header, json]));
  assert.deepEqual(restored.preset, { ...data.preset, defaults: legacy.params });
  assert.equal(restored.params.seed, 0);
  assert.equal(restored.params.promptNeg, 'negative');
  assert.equal(restored.prompt, metadataJob.prompt);
  assert.deepEqual(restored.draft, legacy.draft);
  assert(!JSON.stringify(restored).includes('extraFlags'));
});
test('META accepts all modes independently of checkpoint naming', async () => {
  for (const checkpoint of ['ref2va.safetensors', 'fl2va.safetensors', 'custom.safetensors']) {
    for (const mode of ['T2VA', 'I2VA', 'FL2VA', 'Ref2VA']) {
      const video = await embedMetadata(mp4(), {
        ...metadataJob,
        params: { ...metadataJob.params, mode },
        preset: { ...metadataJob.preset, checkpoint },
      });
      assert.equal((await readMetadata(video)).params.mode, mode);
    }
  }
});

test('MP4 META round trip preserves media bytes, unicode prompt, settings, model and LoRA without private paths', async () => {
  const source = mp4();
  const job = {
    ...metadataJob,
    savedPath: 'C:\\Users\\private\\output.mp4',
    refs: [
      {
        ...metadataJob.refs[0],
        name: 'C:\\Users\\private\\reference.png',
        sourcePath: 'C:\\Users\\private\\reference.png',
      },
    ],
  };
  const result = await embedMetadata(source, job);
  assert.deepEqual(await result.slice(0, source.size).arrayBuffer(), await source.arrayBuffer());
  const saved = await readMetadata(result);
  assert.equal(saved.prompt, metadataJob.prompt);
  assert.deepEqual(saved.params, metadataJob.params);
  assert.equal(saved.preset.loras[0].strength, 0.7);
  assert.equal(saved.preset.videoVae, 'video.safetensors');
  assert.equal(saved.preset.audioVae, 'audio.safetensors');
  assert.equal(saved.refs[0].name, 'reference.png');
  assert.ok(!JSON.stringify(saved).includes('private'));
  assert.equal(await readMetadata(source), null);
  const replaced = await embedMetadata(result, { ...metadataJob, prompt: 'new prompt' });
  assert.equal((await readMetadata(replaced)).prompt, 'new prompt');
});
test('terminal size-zero and 64-bit MP4 boxes remain readable after META insertion', async () => {
  const result = await embedMetadata(mp4(true), metadataJob);
  assert.equal((await readMetadata(result)).params.seed, 42);
  const large = new Uint8Array(16);
  const view = new DataView(large.buffer);
  view.setUint32(0, 1);
  large.set(new TextEncoder().encode('free'), 4);
  view.setBigUint64(8, 16n);
  assert.equal(
    (await readMetadata(await embedMetadata(new Blob([mp4(), large]), metadataJob))).prompt,
    metadataJob.prompt,
  );
});
test('malformed MP4 and oversized or invalid META fail before restoring input', async () => {
  await assert.rejects(readMetadata(new Blob(['not an mp4'])), /MP4/);
  await assert.rejects(readMetadata(new Blob([box('ftyp'), new Uint8Array([0])])), /MP4/);
  await assert.rejects(
    embedMetadata(mp4(), { ...metadataJob, prompt: 'x'.repeat(2 * 1024 * 1024) }),
    /2MiB/,
  );
  assert.throws(
    () => generationMetadata({ ...metadataJob, params: { ...metadataJob.params, seed: -1 } }),
    /seed/,
  );
  const valid = await embedMetadata(mp4(), metadataJob);
  const bytes = new Uint8Array(await valid.arrayBuffer());
  bytes[mp4().size + 24] = 0;
  await assert.rejects(readMetadata(new Blob([bytes])));
});
