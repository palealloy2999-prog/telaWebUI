import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aspectRatios,
  megapixelChoices,
  resolutionFor,
  framesForSeconds,
  nextSeed,
  formatSeconds,
  remainingSeconds,
} from '../webui/src/generation.mjs';
import { buildRequest, generationModes, modeRefs } from '../webui/src/request.mjs';
import { inferGenerationDefaults } from '../launcher/generation-defaults.mjs';

test('all four modes are available regardless of checkpoint', () => {
  assert.deepEqual(generationModes, ['T2VA', 'I2VA', 'FL2VA', 'Ref2VA']);
});

test('mode filters only the submitted media and derives pins from enabled order and actual frames', () => {
  const refs = ['video', 'picture', 'picture', 'audio', 'picture', 'picture'].map((kind, i) =>
    Object.freeze({ kind, enabled: i !== 1, id: String(i) }),
  );
  function request(mode, frames = 124, items = refs) {
    const media = modeRefs(items, mode);
    const params = { mode, size: '128x128', frames, seed: 1, advanced: { pins: 'none,5,6' } };
    return buildRequest(
      'prompt',
      params,
      media.filter((r) => r.enabled).map((r) => r.id),
      media,
    );
  }
  assert.deepEqual(request('T2VA').refs, ['3']);
  assert.deepEqual(request('T2VA').options, []);
  assert.deepEqual(request('I2VA').refs, ['2', '3']);
  assert.deepEqual(request('I2VA').options, ['pins=0']);
  assert.deepEqual(request('FL2VA').refs, ['2', '3', '4']);
  assert.deepEqual(request('FL2VA').options, ['pins=0,123']);
  assert.deepEqual(request('FL2VA', 22).options, ['pins=0,21']);
  assert.deepEqual(request('FL2VA', 22, [...refs].reverse()).refs, ['5', '4', '3']);
  assert.equal(modeRefs(refs, 'FL2VA')[4].role, 'Last');
  assert.deepEqual(request('Ref2VA').refs, ['0', '2', '3', '4', '5']);
  assert.deepEqual(request('Ref2VA').options, ['pins=none,5,6']);
  assert.deepEqual(request(undefined), request('Ref2VA'));
  assert.throws(() => request('I2VA', 22, []), /1枚/);
  assert.throws(() => request('FL2VA', 22, refs.slice(0, 4)), /2枚/);
});

test('all supplied aspect ratios and megapixels produce aligned dimensions near the requested area', () => {
  assert.equal(aspectRatios.length, 9);
  assert.equal(megapixelChoices.length, 16);
  assert.equal(resolutionFor('1:1', 1), '992x992');
  assert.equal(resolutionFor('16:9', 1.5), '1632x928');
  assert.equal(resolutionFor('9:16', 1.5), '928x1632');
  for (const [ratio] of aspectRatios)
    for (const mp of megapixelChoices) {
      const [w, h] = resolutionFor(ratio, mp).split('x').map(Number);
      assert.ok(w > 0 && h > 0 && w % 32 === 0 && h % 32 === 0);
      assert.ok(Math.abs((w * h) / (mp * 1e6) - 1) < 0.08);
    }
});
test('duration uses the requested 24fps formula and 5 modulo 17 frame lattice', () => {
  for (const [seconds, frames] of [
    [0, 5],
    [0.1, 5],
    [1, 39],
    [2, 56],
    [5, 124],
    [5.2, 141],
    [10, 243],
  ])
    assert.equal(framesForSeconds(seconds), frames);
  for (let a = 0; a < 30; a += 0.07) {
    const frames = framesForSeconds(a);
    assert.equal(frames % 17, 5);
    assert.ok(frames >= Math.max(5, Math.round(a * 24)));
    assert.ok(frames - Math.max(5, Math.round(a * 24)) < 17);
  }
  assert.throws(() => framesForSeconds(-1));
});
test('seed modes honor fix, wrap uint32 boundaries and leave the request snapshot explicit', () => {
  assert.equal(nextSeed(42, 'fix'), 42);
  assert.equal(nextSeed(42, 'increment'), 43);
  assert.equal(nextSeed(42, 'decrement'), 41);
  assert.equal(nextSeed(4294967295, 'increment'), 0);
  assert.equal(nextSeed(0, 'decrement'), 4294967295);
  assert.equal(
    nextSeed(42, 'random', () => 7),
    7,
  );
  const request = buildRequest(
    'scene',
    {
      model: '',
      size: '1632x928',
      frames: 124,
      seed: 43,
      seedMode: 'increment',
      aspectRatio: '16:9',
      megapixels: 1.5,
      durationS: 5,
      audio: 'generate',
      advanced: {},
    },
    [],
  );
  assert.equal(request.seed, 43);
  for (const key of ['seedMode', 'aspectRatio', 'megapixels', 'durationS'])
    assert.ok(!Object.hasOwn(request, key));
});
test('time display stays in seconds; ETA is unavailable until there is usable progress', () => {
  assert.equal(formatSeconds(135.3), '135.3秒');
  assert.equal(formatSeconds(undefined), '算出中');
  assert.equal(remainingSeconds(20, 25), 60);
  assert.equal(remainingSeconds(20, 0), undefined);
});
test('known H3 server defaults reflect startup overrides while unknown presets stay unknown', () => {
  const header = { 'blocks.0.attn.qkv_proj.weight': { dtype: 'I8' } };
  assert.deepEqual(inferGenerationDefaults(header), { steps: 6, cfg: 0, sampler: 'lcm' });
  assert.deepEqual(
    inferGenerationDefaults(header, ['--steps', '4', '--cfg=1', '--sampler', 'euler']),
    { steps: 4, cfg: 1, sampler: 'euler' },
  );
  assert.equal(inferGenerationDefaults(header, ['--knots', '1,0.5,0']).steps, 2);
  assert.equal(inferGenerationDefaults(header, ['--sampler=piflow']).steps, 4);
  assert.equal(inferGenerationDefaults(header, ['--preset=external.txt']).steps, null);
});
