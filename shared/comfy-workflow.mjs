import { modeRefs, numbered } from './references.mjs';
import { formDefaults } from './generation.mjs';

// Only build known core nodes. Never import a graph or file paths from the source MP4.
export function comfyWorkflow({ params: p, prompt, preset = {}, refs }) {
  const nodes = [],
    links = [];
  function node(type, x, y, size, widgets, outputs, title) {
    const id = nodes.length + 1;
    const n = {
      id,
      type,
      pos: [x, y],
      size,
      flags: {},
      order: id - 1,
      mode: 0,
      inputs: [],
      outputs: outputs.map((item, slot_index) => {
        const [type, name = type] = item.split(':');
        return { name, type, links: [], slot_index };
      }),
      properties: { 'Node name for S&R': type },
      widgets_values: widgets,
      title,
    };
    nodes.push(n);
    return n;
  }
  function wire(target, name, source, slot = 0) {
    const output = source.outputs[slot];
    const id = links.length + 1;
    links.push([id, source.id, slot, target.id, target.inputs.length, output.type]);
    target.inputs.push({ name, type: output.type, link: id });
    output.links.push(id);
  }
  const mode = p.mode || 'Ref2VA';
  const [width, height] = p.size.split('x').map(Number);
  const still = mode === 'Image';
  const { steps, cfg, sampler } = formDefaults(
    p,
    still ? { steps: 6, cfg: 1, sampler: 'euler' } : {},
  );
  const { knots, shift, denoise } = p.advanced;
  const shifts = shift?.split('/').map(Number);
  const pair =
    shifts?.length === 2 && shifts.every((v) => Number.isFinite(v) && v > 0) ? shifts : [12, 3];
  const audio = p.audio !== 'none' && p.frames !== 1;
  const notes = [
    mode + ' · ' + width + ' × ' + height + ' · ' + p.frames + ' frames · 24 fps',
    'Seed ' + p.seed + ' · CFG ' + cfg + ' · ' + steps + ' steps',
    'Sampler: ' + sampler + ' · Shift: ' + (shift || pair.join('/')),
    'Schedule: ' + (knots ? 'ManualSigmas (' + steps + ' steps)' : 'simple (ComfyUI)'),
    'Audio: ' + (p.audio || 'generate'),
  ];
  if (still) {
    notes[0] = 'H3 Image · ' + width + ' × ' + height;
    notes.pop();
    if (!p.steps && !knots)
      notes.push('tela auto schedule (checkpoint PDD). ComfyUI fallback: 6 steps, simple.');
  }
  const checkpoint = (p.model || preset.checkpoint || '').split(/[\\/]/).pop();
  if (p.upscale)
    notes.push(
      'tela Upscale ×' + p.upscale.scale + ' · ' + p.upscale.model + ' · ' + p.upscale.vae,
    );
  let model = node('UNETLoader', 0, 0, [390, 92], [checkpoint, 'default'], ['MODEL']);
  const loras = preset.loras || [];
  for (const [i, lora] of loras.entries()) {
    const next = node(
      'LoraLoaderModelOnly',
      0,
      150 + i * 150,
      [390, 96],
      [lora.file, lora.strength],
      ['MODEL'],
      'LoRA ' + (i + 1),
    );
    wire(next, 'model', model);
    model = next;
  }
  const shifted = node('MiniMaxH3SigmaShift', 0, 150 + loras.length * 150, [390, 104], pair, [
    'MODEL',
  ]);
  wire(shifted, 'model', model);
  const clip = node(
    'CLIPLoader',
    460,
    0,
    [390, 116],
    [preset.textEncoder || '', 'minimax', 'default'],
    ['CLIP'],
  );
  const split = !still && preset.videoVaeSplit;
  const vae = node(
    'VAELoader',
    460,
    180,
    [390, 68],
    [(still ? preset.imageVae : split ? split.encoder : preset.videoVae) || ''],
    ['VAE'],
    still ? 'Image VAE' : split ? 'Video VAE Encoder' : 'Video VAE',
  );
  const decoder = split
    ? node('VAELoader', 460, 440, [390, 68], [split.decoder || ''], ['VAE'], 'Video VAE Decoder')
    : vae;
  const audioVae = still
    ? null
    : node('VAELoader', 460, 310, [390, 68], [preset.audioVae || ''], ['VAE'], 'Audio VAE');
  const videoReady = split ? split.encoder && split.decoder : preset.videoVae;
  if (!preset.textEncoder || (still ? !preset.imageVae : !videoReady || !preset.audioVae))
    notes.push('Select local files for blank tela defaults.');
  const refMode = mode === 'Ref2VA';
  const values = still ? [prompt, width, height] : [prompt, width, height, p.frames];
  if (refMode) values.push('match');
  const positive = node(
    still
      ? 'MiniMaxH3ImageConditioning'
      : refMode
        ? 'MiniMaxH3ReferenceToVideo'
        : 'MiniMaxH3ImageToVideo',
    960,
    0,
    [520, 520],
    values,
    ['CONDITIONING:positive', 'LATENT'],
  );
  wire(positive, 'clip', clip);
  wire(positive, 'vae', vae);
  if (refMode) wire(positive, 'audio_vae', audioVae);
  const negative = node(
    'CLIPTextEncode',
    960,
    590,
    [520, 190],
    [p.promptNeg || ''],
    ['CONDITIONING'],
    'Negative prompt',
  );
  wire(negative, 'clip', clip);

  const active = numbered(modeRefs(refs, mode, p.audio, p.frames), p).filter((r) => r.enabled);
  const videos = active.filter((r) => r.kind === 'video');
  const sounds = active.filter((r) => r.kind === 'audio');
  const forced = p.audio === 'forced' && videos.length === 1 && sounds.length === 1;
  const media = [];
  let y = split ? 580 : 450;
  for (const r of active) {
    const image = r.kind === 'picture',
      video = r.kind === 'video';
    const type = image ? 'LoadImage' : video ? 'LoadVideo' : 'LoadAudio';
    const title = (r.role || r.token || r.kind) + ' · ' + r.name;
    notes.push(title);
    const loader = node(
      type,
      460,
      y,
      [390, image ? 340 : video ? 310 : 160],
      image ? [r.name, 'image'] : [r.name],
      image ? ['IMAGE', 'MASK'] : video ? ['VIDEO'] : ['AUDIO'],
      title,
    );
    y += image ? 410 : video ? 380 : 230;
    if (video) {
      const split = node(
        'GetVideoComponents',
        460,
        y,
        [390, 95],
        [],
        ['IMAGE:images', 'AUDIO:audio', 'FLOAT:fps'],
      );
      wire(split, 'video', loader);
      media.push({ r, loader: split });
      y += 165;
    } else media.push({ r, loader });
  }
  let conditioning = positive;
  if (still) {
    for (let i = 0; i < Math.min(100, media.length + 1); i++) {
      const name = 'images.image_' + i;
      if (media[i]) wire(positive, name, media[i].loader);
      else positive.inputs.push({ name, type: 'IMAGE', link: null });
      Object.assign(positive.inputs.at(-1), { shape: 7, label: 'image_' + i });
    }
    positive.size[1] = Math.max(520, positive.inputs.length * 23 + 300);
    negative.pos[1] = positive.size[1] + 70;
  } else if (refMode) {
    // Dynamic slots are zero-based. Keep gaps in soundtrack indices for silent videos.
    const groups = { ref_image: [], ref_video: [], ref_video_audio: [], ref_audio: [] };
    for (const { r, loader } of media) {
      if (r.kind === 'picture') groups.ref_image.push([loader]);
      if (r.kind === 'video') {
        const i = groups.ref_video.push([loader]) - 1;
        if (r.hasAudio === true && (r.audioToken || r.uncertain) && !forced)
          groups.ref_video_audio[i] = [loader, 1];
      }
      if (r.kind === 'audio' && (r.token || r.uncertain)) {
        if (forced) groups.ref_video_audio[0] = [loader];
        else groups.ref_audio.push([loader]);
      }
    }
    for (const [key, entries] of Object.entries(groups)) {
      const max = key === 'ref_image' ? 9 : 3;
      for (let i = 0; i < Math.min(entries.length + 1, max); i++) {
        const name = key + 's.' + key + '_' + i;
        if (entries[i]) wire(positive, name, ...entries[i]);
        else
          positive.inputs.push({
            name,
            type: key.includes('audio') ? 'AUDIO' : 'IMAGE',
            link: null,
          });
        Object.assign(positive.inputs.at(-1), { shape: 7, label: key + '_' + i });
      }
      if (entries.length > max) notes.push(key + ': ComfyUI input limit ' + max);
    }
    positive.size[1] = Math.max(520, positive.inputs.length * 23 + 300);
    negative.pos[1] = positive.size[1] + 70;
  } else {
    let guides = 0;
    for (const { r, loader } of media) {
      if (r.kind === 'picture')
        wire(positive, r.role === 'First' ? 'first_frame' : 'last_frame', loader);
      if (r.kind === 'audio') {
        const guide = node(
          'MiniMaxH3AddGuide',
          960,
          850 + guides++ * 230,
          [520, 165],
          [0],
          ['CONDITIONING:positive'],
        );
        wire(guide, 'positive', conditioning);
        wire(guide, 'audio_vae', audioVae);
        wire(guide, 'latent', positive, 1);
        wire(guide, 'audio', loader);
        conditioning = guide;
      }
    }
  }

  const chosen = ['res_2s', 'piflow'].includes(sampler) ? 'euler' : sampler;
  if (chosen !== sampler) notes.push('No matching core sampler. Placeholder: ' + chosen);
  const samplerNode = node('KSamplerSelect', 1560, 0, [350, 70], [chosen], ['SAMPLER']);
  const schedule = knots
    ? node(
        'ManualSigmas',
        1560,
        135,
        [350, 80],
        [knots],
        ['SIGMAS'],
        'Manual Sigmas · ' + steps + ' steps',
      )
    : node(
        'BasicScheduler',
        1560,
        135,
        [350, 120],
        ['simple', steps, Number(denoise || 1)],
        ['SIGMAS'],
      );
  if (!knots) wire(schedule, 'model', shifted);
  const sample = node(
    'SamplerCustom',
    1560,
    330,
    [350, 270],
    [true, p.seed, 'fixed', cfg],
    ['LATENT:output', 'LATENT:denoised_output'],
  );
  wire(sample, 'model', shifted);
  wire(sample, 'positive', conditioning);
  wire(sample, 'negative', negative);
  wire(sample, 'sampler', samplerNode);
  wire(sample, 'sigmas', schedule);
  wire(sample, 'latent_image', positive, 1);
  const decode = node('VAEDecode', 1990, 0, [260, 85], [], ['IMAGE']);
  wire(decode, 'samples', sample);
  wire(decode, 'vae', decoder);
  if (still) {
    const save = node('SaveImage', 2330, 0, [400, 410], ['telaWebUI'], []);
    wire(save, 'images', decode);
  } else {
    const create = node('CreateVideo', 2330, 0, [300, 150], [24, 8, 'sRGB'], ['VIDEO']);
    wire(create, 'images', decode);
    if (audio) {
      const sound = node('VAEDecodeAudio', 1990, 170, [260, 85], [], ['AUDIO']);
      wire(sound, 'samples', sample);
      wire(sound, 'vae', audioVae);
      wire(create, 'audio', sound);
    }
    const save = node(
      'SaveVideo',
      2330,
      220,
      [400, 410],
      ['video/telaWebUI', 'auto', 'auto', 'auto'],
      ['VIDEO:video'],
    );
    wire(save, 'video', create);
  }
  node(
    'Note',
    1560,
    680,
    [510, Math.max(240, notes.length * 26)],
    [notes.join('\n')],
    [],
    'telaWebUI · ' + mode,
  );
  return {
    version: 0.4,
    last_node_id: nodes.length,
    last_link_id: links.length,
    nodes,
    links,
    groups: [],
    config: {},
    extra: {},
  };
}
