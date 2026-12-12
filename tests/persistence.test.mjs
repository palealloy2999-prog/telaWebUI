import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { captureGeneration, restoreGenerationRefs } from '../webui/src/persistence.mjs';
import { formDefaults } from '../webui/src/generation.mjs';
import { parseSamplerNames } from '../scripts/generate-samplers.mjs';

test('generation input survives structured cloning with reference bytes, order, identity and enabled state', async (t) => {
  const file = new File(['image contents'], 'ref.png', { type: 'image/png', lastModified: 1234 });
  const refs = [
    {
      id: 'first',
      kind: 'picture',
      name: file.name,
      enabled: true,
      file,
      sourcePath: 'refs/ref.png',
      thumbUrl: 'blob:old',
      width: 320,
      height: 240,
    },
    {
      id: 'second',
      kind: 'audio',
      name: 'sound.wav',
      enabled: false,
      file: new File(['sound'], 'sound.wav', { type: 'audio/wav', lastModified: 5678 }),
      thumbUrl: 'blob:old2',
    },
  ];
  const params = {
    size: '1632x928',
    frames: 124,
    seed: 44,
    seedMode: 'increment',
    sampler: 'euler',
    advanced: { shift: '12/3' },
  };
  const snapshot = captureGeneration('saved prompt', params, refs);
  params.seed = 999;
  refs.reverse();
  const cloned = structuredClone(snapshot);
  const restored = restoreGenerationRefs(cloned);
  t.after(() => restored.forEach((ref) => URL.revokeObjectURL(ref.thumbUrl)));
  assert.equal(cloned.prompt, 'saved prompt');
  assert.equal(cloned.params.seed, 44);
  assert.deepEqual(
    restored.map((ref) => [ref.id, ref.enabled]),
    [
      ['first', true],
      ['second', false],
    ],
  );
  assert.equal(restored[0].file.name, 'ref.png');
  assert.equal(restored[0].file.lastModified, 1234);
  assert.equal(await restored[0].file.text(), 'image contents');
  assert.equal(restored[0].sourcePath, 'refs/ref.png');
  assert.equal(restored[0].width, 320);
  assert.ok(restored[0].thumbUrl.startsWith('blob:'));
  assert.ok(!Object.hasOwn(cloned.refs[0], 'thumbUrl'));
});
test('invalid saved input is rejected before creating restored media', () => {
  assert.throws(() => restoreGenerationRefs({ version: 0, refs: [] }));
  assert.throws(() =>
    restoreGenerationRefs({
      version: 1,
      prompt: 'x',
      params: { size: '32x32', advanced: {} },
      refs: [{ kind: 'picture', name: 'x', file: 'not a blob' }],
    }),
  );
});
test('sampler dropdown data matches the native sampler_names table when source is available', async () => {
  const native = await fs
    .readFile(new URL('../tela/native/src/models/common/sampler.h', import.meta.url), 'utf8')
    .catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
  const generated = JSON.parse(
    await fs.readFile(new URL('../webui/src/generated/samplers.json', import.meta.url), 'utf8'),
  );
  if (native !== null) assert.deepEqual(generated, parseSamplerNames(native));
  assert.deepEqual(
    parseSamplerNames(
      'sampler_names[] = {\n { "lcm", Sampler::LCM },\n { "euler", Sampler::Euler },\n};',
    ),
    ['lcm', 'euler'],
  );
  assert.ok(generated.includes('lcm'));
  assert.throws(() => parseSamplerNames('no table'));
});
test('configured form defaults fill omitted fields without replacing explicit values', () => {
  assert.equal(formDefaults().sampler, 'lcm');
  const configured = { steps: 4, cfg: 1, sampler: 'euler' };
  assert.deepEqual(formDefaults({}, configured), configured);
  assert.deepEqual(formDefaults({ steps: 8, cfg: 0, sampler: 'lcm' }, configured), {
    steps: 8,
    cfg: 0,
    sampler: 'lcm',
  });
});
