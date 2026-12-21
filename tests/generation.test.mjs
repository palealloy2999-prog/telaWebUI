import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { probeAudio } from '../launcher/reference-audio.mjs';
import assert from 'node:assert/strict';
import {
  aspectRatios,
  megapixelChoices,
  restoreResolution,
  validWorkspaceResolution,
  resolutionFor,
  framesForSeconds,
  nextSeed,
  validSeed,
  submissionParams,
  scheduledParams,
  formatSeconds,
  remainingSeconds,
  generationStage,
  isUpscaling,
  timingRows,
} from '../webui/src/generation.mjs';
import {
  buildRequest,
  workspaceParams,
  generationModes,
  modeRefs,
  numbered,
  promptContext,
  referenceTokens,
  refWarnings,
} from '../webui/src/request.mjs';
import { inferGenerationDefaults } from '../launcher/generation-defaults.mjs';

test('Run keeps every generation field and both request formats isolated', () => {
  const video = {
    mode: 'T2VA',
    model: 'video',
    seed: 11,
    seedMode: 'fix',
    aspectRatio: '16:9',
    megapixels: 0.6,
    size: resolutionFor('16:9', 0.6),
    durationS: 5,
    frames: 124,
    steps: 8,
    cfg: 5,
    sampler: 'lcm',
    audio: 'generate',
    spark: true,
    promptNeg: 'video negative',
    sheetMegapixels: 0.3,
    guideMegapixels: 0.4,
    upscale: { scale: 2 },
    advanced: { shift: '6/3', crf: '18', 'window-frames': '124' },
  };
  const image = {
    mode: 'Image',
    model: 'image',
    seed: 22,
    seedMode: 'increment',
    aspectRatio: '1:1',
    megapixels: 4,
    size: '2016x2016',
    frames: 1,
    cfg: 1,
    sampler: 'euler',
    audio: 'none',
    spark: false,
    promptNeg: 'image negative',
    sheetMegapixels: 0.8,
    advanced: { shift: '3' },
  };
  const original = structuredClone({ video, image });
  for (const p of [image, video, image]) {
    const still = p === image;
    const params = submissionParams(workspaceParams(p, still), {
      steps: 10,
      cfg: 3,
      sampler: 'other',
    });
    assert.deepEqual(params, {
      ...p,
      seed: still ? 23 : 11,
      ...(still ? { steps: undefined } : {}),
    });
    const req = buildRequest(still ? 'picture' : 'movie', params, still ? ['ref'] : []);
    assert.deepEqual(
      req,
      still
        ? {
            prompt: 'picture',
            prompt_neg: 'image negative',
            model: 'image',
            size: image.size,
            seed: 23,
            cfg: 1,
            sampler: 'euler',
            refs: ['ref'],
            options: ['spark=off', 'sheet-megapixels=0.8', 'shift=3'],
            output_format: 'png',
            response_format: 'url',
          }
        : {
            prompt: 'movie',
            prompt_neg: 'video negative',
            model: 'video',
            size: video.size,
            frames: 124,
            audio: 'generate',
            seed: 11,
            steps: 8,
            cfg: 5,
            sampler: 'lcm',
            refs: [],
            options: [
              'spark=on',
              'sheet-megapixels=0.3',
              'guide-megapixels=0.4',
              'shift=6/3',
              'crf=18',
              'window-frames=124',
            ],
          },
    );
  }
  assert.deepEqual({ video, image }, original);
  assert.equal(restoreResolution({ ...video, size: image.size }, false).size, video.size);
  assert.equal(workspaceParams(image, false).frames, 124);
  assert.equal(validWorkspaceResolution(image, false), false);
  assert.equal(validWorkspaceResolution(video, true), false);
  assert.equal(restoreResolution(video, true).size, image.size);
  assert.equal(restoreResolution(image, false).size, video.size);
});

test('job stages follow tela progress boundaries and the submitted schedule', () => {
  for (const [pct, label] of [
    [1, '生成準備中'],
    [5, 'エンコード中'],
    [15, 'サンプリング準備中'],
    [18, 'サンプリング中 Step 1 / 6'],
    [29, 'サンプリング中 Step 2 / 6'],
    [48, 'サンプリング中 Step 3 / 6'],
    [85, 'サンプリング中 Step 6 / 6'],
    [86, 'デコード中'],
    [95, '出力処理中'],
    [99, '最終処理中'],
    [100, '完了'],
  ])
    assert.equal(generationStage(pct, 6), label);
  assert.equal(generationStage(50, null), 'サンプリング中');
  const params = scheduledParams({ steps: 20, advanced: { knots: '1,0.5,0' } });
  assert.equal(generationStage(51, params.steps), 'サンプリング中 Step 2 / 2');
});

test('v0.5.26 weights upscale progress and reserves 99% for finalization', () => {
  const job = { version: '0.5.26', status: 'in_progress', params: { upscale: { scale: 2 } } };
  for (const progress of [18, 68, 86, 95, 99])
    assert.equal(isUpscaling({ ...job, progress }), false);
  for (const progress of [69, 77, 85]) assert.equal(isUpscaling({ ...job, progress }), true);
  assert.equal(isUpscaling({ ...job, progress: 77, params: {} }), false);
  assert.equal(generationStage(50, 6, job), 'サンプリング中 Step 4 / 6');
  assert.equal(generationStage(50, 6, { ...job, params: {} }), 'サンプリング中 Step 3 / 6');
});

test('only active upscale jobs at the 99% plateau use indeterminate progress', () => {
  const job = { status: 'in_progress', progress: 99, params: { upscale: { scale: 2 } } };
  assert.equal(isUpscaling(job), true);
  for (const progress of [95, 98, 100]) assert.equal(isUpscaling({ ...job, progress }), false);
  for (const status of ['queued', 'completed', 'failed'])
    assert.equal(isUpscaling({ ...job, status }), false);
  assert.equal(isUpscaling({ ...job, params: {} }), false);
  for (const upscaler of ['off', 'none', '', 'seedvr2-7b'])
    assert.equal(
      isUpscaling({ ...job, params: { advanced: { upscaler } } }),
      upscaler === 'seedvr2-7b',
    );
});

test('timings use reported milliseconds in pipeline order and omit unavailable measurements', () => {
  assert.deepEqual(
    timingRows({
      wall_ms: 2000,
      encode_ms: 0,
      dit_ms: 1234,
      decode_ms: 20,
      io_ms: 5,
      cache_hit: false,
    }),
    [
      ['エンコード', '0.000秒'],
      ['DiT推論', '1.234秒'],
      ['デコード', '0.020秒'],
      ['入出力', '0.005秒'],
      ['総処理時間', '2.000秒'],
      ['キャッシュヒット', 'なし'],
    ],
  );
  assert.deepEqual(timingRows({ wall_ms: null }), []);
});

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
  assert.equal(nextSeed(4294967295, 'increment'), 1);
  assert.equal(nextSeed(1, 'decrement'), 4294967295);
  assert.equal(
    nextSeed(42, 'random', () => 0),
    1,
  );
  assert.throws(() => nextSeed(0, 'fix'), /乱数/);
  assert.throws(() => validSeed(0), /再現/);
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

test('replay always uses the recorded seed, including random and increment modes', () => {
  for (const seedMode of ['random', 'increment', 'decrement', 'fix']) {
    const previous = Object.freeze({ seed: 42, seedMode });
    assert.deepEqual(submissionParams(previous, {}, true), previous);
    const legacy = Object.freeze({ seed: 0, seedMode });
    assert.throws(() => submissionParams(legacy, {}, true), /再現/);
    assert.equal(legacy.seed, 0);
  }
  assert.equal(submissionParams({ seed: 42, seedMode: 'increment' }, {}).seed, 43);
  assert.equal(submissionParams({ seed: 1 }, {}).steps, 4);
});

test('knots supersede form steps and survive history replay without changing ordinary steps', () => {
  const params = {
    size: '128x128',
    frames: 22,
    seed: 33,
    steps: 4,
    seedMode: 'increment',
    advanced: {},
  };
  const request = (p, preset) => buildRequest('scene', p, [], [], preset);
  assert.equal(request(params).steps, 4);
  for (const preset of [
    { extraFlags: ['--knots', '1,0.6,0'] },
    { extraFlags: ['--knots=1,0.6,0'] },
    { defaults: { advanced: { knots: '1,0.6,0' } } },
    { defaults: { knots: '1,0.6,0' } },
  ]) {
    const snapshot = scheduledParams(params, preset);
    assert.equal(snapshot.steps, 2);
    const payload = request(params, preset);
    assert(!('steps' in payload));
    assert.deepEqual(payload.options, ['knots=1,0.6,0']);
    assert.deepEqual(request(snapshot), payload);
    assert.equal(request(snapshot).seed, 33);
    assert.deepEqual(request({ ...params, advanced: { knots: '1,0' } }, preset).options, [
      'knots=1,0',
    ]);
  }
  assert.equal(request(params, { extraFlags: ['--knots=1,0', '--steps=6'] }).steps, 4);
  for (const knots of ['1,1,0', '1,,0', '-1,0', '1.2,0', '1', 'abc,0', '1,0,0.1'])
    assert.throws(() => request({ ...params, advanced: { knots } }), /knots/);
  assert.throws(() => request({ ...params, seed: 0 }), /再現/);
  assert.deepEqual(params.advanced, {});
});

test('Ref2VA audio numbering matches mixed H3 guide and standalone token order', () => {
  const params = { mode: 'Ref2VA', audio: 'generate', frames: 124, size: '1024x576' };
  const wav = { kind: 'audio', enabled: true };
  const video = { kind: 'video', enabled: true, hasAudio: true };
  const silent = { ...video, hasAudio: false };
  const refs = [wav, video, silent, { ...video, enabled: false }, { ...video }];
  const mapped = numbered(refs, params);
  assert.deepEqual(
    mapped.map((r) => r.audioToken),
    ['', '<Audio 1>', '', '', '<Audio 2>'],
  );
  assert.equal(mapped[0].token, '<Audio 3>');
  assert.deepEqual(refWarnings('<Audio 3> <Video 2> <Audio 1>', refs, params), []);
  assert.equal(
    promptContext(params, refs).references,
    '<Audio 3>, <Video 1> + <Audio 1>, <Video 2>, <Video 3> + <Audio 2>',
  );
  assert.deepEqual(referenceTokens([silent, video, wav], params), [
    '<Video 1>',
    '<Video 2>',
    '<Audio 1>',
    '<Audio 2>',
  ]);
  assert.deepEqual(referenceTokens([video, wav], { ...params, audio: 'forced' }), [
    '<Video 1>',
    '<Audio 1>',
  ]);
  assert.deepEqual(referenceTokens([video, wav], { ...params, audio: 'none' }), ['<Video 1>']);
  assert.equal(modeRefs([wav], 'Ref2VA', 'none')[0].enabled, false);
  assert.deepEqual(referenceTokens([video, wav], { ...params, advanced: { remake: 'on' } }), [
    '<Video 1>',
  ]);
  assert.deepEqual(referenceTokens([video, wav], { ...params, frames: 1 }), ['<Video 1>']);
  const unknown = [{ ...video, hasAudio: null }, video, wav];
  assert.deepEqual(referenceTokens(unknown, params), ['<Video 1>', '<Video 2>']);
  assert.match(refWarnings('<Audio 1>', unknown, params)[0], /確認/);
  assert(!promptContext(params, unknown).references.includes('<Audio'));
});

test('bundled ffprobe distinguishes silent audio streams, absent tracks and unreadable media', async (t) => {
  const root = path.resolve(import.meta.dirname, '..');
  const exe = path.join(root, 'runtime', 'tools', 'ffmpeg.exe');
  if (!existsSync(exe) || !existsSync(path.join(root, 'runtime', 'tools', 'ffprobe.exe')))
    return t.skip('optional Windows FFmpeg runtime missing');
  for (const audio of [false, true]) {
    const bytes = execFileSync(
      exe,
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=size=64x64:rate=24',
        ...(audio ? ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo'] : []),
        '-t',
        '0.5',
        '-c:v',
        'mpeg4',
        '-c:a',
        'aac',
        '-movflags',
        'frag_keyframe+empty_moov',
        '-f',
        'mp4',
        'pipe:1',
      ],
      { windowsHide: true },
    );
    assert.equal(await probeAudio(root, Readable.from([bytes])), audio);
  }
  assert.equal(await probeAudio(root, Readable.from(['not a video'])), null);
});
