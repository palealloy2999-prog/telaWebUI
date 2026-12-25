import { test } from 'node:test';
import assert from 'node:assert/strict';
import { embedMetadata, readMetadata, generationMetadata } from '../shared/mp4-metadata.mjs';
import { mp4, box, metadataJob, readWorkflow } from './fixtures/mp4.mjs';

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
  assert.equal(
    (await readWorkflow(replaced)).nodes.find((n) => n.type === 'MiniMaxH3ReferenceToVideo')
      .widgets_values[0],
    'new prompt',
  );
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
function verifyGraph(graph) {
  const byId = (id) => graph.nodes.find((n) => n.id === id);
  for (const [id, from, out, to, input, type] of graph.links) {
    const source = byId(from).outputs[out],
      target = byId(to).inputs[input];
    assert.equal(source.type, type);
    assert.ok(source.links.includes(id));
    assert.equal(target.type, type);
    assert.equal(target.link, id);
  }
  const find = (type) => graph.nodes.find((n) => n.type === type);
  const source = (node, name) =>
    byId(graph.links[node.inputs.find((i) => i.name === name).link - 1][1]);
  assert.equal(source(find('SaveVideo'), 'video').type, 'CreateVideo');
  return { find, source };
}

test('separate video VAEs survive META and connect to the corresponding workflow stages', async () => {
  const videoVaeSplit = { encoder: 'enc.safetensors', decoder: 'dec.safetensors' };
  const result = await embedMetadata(mp4(), {
    ...metadataJob,
    params: { ...metadataJob.params, mode: 'Ref2VA' },
    preset: { ...metadataJob.preset, videoVae: '', videoVaeSplit },
  });
  assert.deepEqual((await readMetadata(result)).preset.videoVaeSplit, videoVaeSplit);
  const { find, source } = verifyGraph(await readWorkflow(result));
  assert.equal(
    source(find('MiniMaxH3ReferenceToVideo'), 'vae').widgets_values[0],
    videoVaeSplit.encoder,
  );
  assert.equal(source(find('VAEDecode'), 'vae').widgets_values[0], videoVaeSplit.decoder);
});
test('ComfyUI workflow uses the submitted prompt, effective schedule, model chain and enabled pins', async () => {
  const picture = (name) => ({ ...metadataJob.refs[0], name });
  for (const mode of ['T2VA', 'I2VA', 'FL2VA', 'Ref2VA']) {
    const llm = mode === 'FL2VA';
    const prompt = llm ? 'Edited LLM result' : metadataJob.prompt;
    const unused = llm ? 'private draft' : 'irrelevant LLM';
    const job = {
      ...metadataJob,
      prompt,
      draft: { original: llm ? unused : prompt, output: llm ? prompt : unused, useLlm: llm },
      params: {
        ...metadataJob.params,
        mode,
        steps: 2,
        cfg: 1.5,
        promptNeg: 'noise',
        advanced: { knots: '1,0.6,0' },
      },
      preset: {
        ...metadataJob.preset,
        textEncoder: 'encoder.safetensors',
        extraFlags: ['--shift', '6/3', '--work-dir', 'privateDir'],
        loras: [...metadataJob.preset.loras, { file: 'b.safetensors', strength: 0.5 }],
      },
      refs: [
        { ...picture('disabled.png'), enabled: false },
        picture('privateDir/a.png'),
        picture('b.png'),
      ],
    };
    const result = await embedMetadata(mp4(), job);
    const graph = await readWorkflow(result);
    assert.ok(!JSON.stringify(graph).includes(unused));
    assert.doesNotMatch(JSON.stringify(graph), /privateDir|disabled.png|extraFlags/);
    const { find, source } = verifyGraph(graph);
    const h3 = find(mode === 'Ref2VA' ? 'MiniMaxH3ReferenceToVideo' : 'MiniMaxH3ImageToVideo');
    assert.equal(Object.hasOwn(h3, 'title'), false);
    assert.deepEqual(h3.widgets_values.slice(0, 4), [prompt, 128, 128, 22]);
    assert.equal(find('CLIPTextEncode').widgets_values[0], 'noise');
    assert.equal(find('CLIPLoader').widgets_values[0], 'encoder.safetensors');
    assert.deepEqual(find('MiniMaxH3SigmaShift').widgets_values, [6, 3]);
    const last = source(find('MiniMaxH3SigmaShift'), 'model');
    assert.deepEqual(last.widgets_values, ['b.safetensors', 0.5]);
    assert.deepEqual(source(last, 'model').widgets_values, ['adapter.safetensors', 0.7]);
    assert.equal(source(source(last, 'model'), 'model').widgets_values[0], 'model.safetensors');
    const sample = find('SamplerCustom');
    assert.deepEqual(sample.widgets_values, [true, 42, 'fixed', 1.5]);
    assert.equal(source(sample, 'sigmas').widgets_values[0], '1,0.6,0');
    assert.equal(source(sample, 'sampler').widgets_values[0], 'lcm');
    assert.equal(
      graph.nodes.filter((n) => n.type === 'LoadImage').length,
      { T2VA: 0, I2VA: 1, FL2VA: 2, Ref2VA: 2 }[mode],
    );
    if (mode === 'I2VA' || mode === 'FL2VA')
      assert.equal(source(h3, 'first_frame').widgets_values[0], 'a.png');
    if (mode === 'FL2VA') assert.equal(source(h3, 'last_frame').widgets_values[0], 'b.png');
    if (mode === 'Ref2VA')
      assert.equal(source(h3, 'ref_images.ref_image_1').widgets_values[0], 'b.png');
  }
});
test('ComfyUI matches video soundtracks by slot, preserves standalone audio and regular steps', async () => {
  const refs = [
    { kind: 'video', name: 'silent.mp4', hasAudio: false },
    { kind: 'audio', name: 'song.wav' },
    { kind: 'video', name: 'voice.mp4', hasAudio: true },
  ].map((r) => ({ ...r, enabled: true }));
  for (const audio of ['generate', 'none', 'forced']) {
    const blob = await embedMetadata(mp4(), {
      ...metadataJob,
      refs: audio === 'forced' ? refs.slice(1) : refs,
      params: { ...metadataJob.params, audio, steps: 32, sampler: 'euler' },
    });
    const { find, source } = verifyGraph(await readWorkflow(blob));
    const h3 = find('MiniMaxH3ReferenceToVideo');
    assert.deepEqual(find('BasicScheduler').widgets_values, ['simple', 32, 1]);
    if (audio === 'generate') {
      assert.equal(
        source(h3, 'ref_video_audios.ref_video_audio_1'),
        source(h3, 'ref_videos.ref_video_1'),
      );
      assert.equal(source(h3, 'ref_audios.ref_audio_0').widgets_values[0], 'song.wav');
      assert.equal(
        h3.inputs.find((i) => i.name === 'ref_video_audios.ref_video_audio_0').link,
        null,
      );
    } else if (audio === 'forced') {
      assert.equal(source(h3, 'ref_video_audios.ref_video_audio_0').type, 'LoadAudio');
    } else {
      assert.ok(!find('LoadAudio'));
      assert.ok(!h3.inputs.some((i) => i.type === 'AUDIO' && i.link));
    }
  }
});
