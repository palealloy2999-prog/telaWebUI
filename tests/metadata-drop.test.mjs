import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSettingsMetadata } from '../webui/src/metadata-drop.ts';
import { referenceKind, pastedMedia } from '../webui/src/clipboard.ts';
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
