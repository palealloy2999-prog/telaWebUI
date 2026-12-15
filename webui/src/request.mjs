import { tr } from './i18n.mjs';
import { scheduledParams, validSeed, framesForSeconds } from './generation.mjs';
export const advancedKeys = [
  'spark-warmup',
  'shift',
  'knots',
  'ref-tokens',
  'ref-cache',
  'step-cache',
  'window-frames',
  'window-overlap',
  'window-rope',
  'window-blend',
  'denoise',
  'crf',
  'pix_fmt',
  'upscaler',
  'refmod',
  'pins',
  'keyframe-until',
  'remake',
  'facefix',
];
export const imageKeys = [
  'spark-warmup',
  'shift',
  'knots',
  'ref-tokens',
  'ref-cache',
  'step-cache',
];
// Project a snapshot onto the fields supported by the destination tab.
export function workspaceParams(params, image) {
  if (!image) {
    if (params.mode !== 'Image') return params;
    if (params.frames === 1) {
      const durationS = params.durationS || 5;
      return { ...params, mode: 'T2VA', durationS, frames: framesForSeconds(durationS) };
    }
    return { ...params, mode: 'T2VA' };
  }
  const next = { ...params, mode: 'Image', audio: 'none', frames: 1 };
  delete next.durationS;
  delete next.guideMegapixels;
  delete next.upscale;
  next.advanced = Object.fromEntries(
    Object.entries(params.advanced ?? {}).filter(([key]) => imageKeys.includes(key)),
  );
  return next;
}

const flModes = ['T2VA', 'I2VA', 'FL2VA'];
export const generationModes = [...flModes, 'Ref2VA'];
/**
 * @template { { enabled: boolean, kind: string } } T
 * @param {T[]} refs
 * @param {string | undefined} mode
 * @returns {(T & {role: string})[]}
 */
export function modeRefs(refs, mode, audio = 'generate', frames = 0) {
  let index = 0;
  return refs.map((ref) => {
    let role = mode === 'Image' && ref.kind !== 'picture' ? '対象外' : '';
    if (ref.enabled && ref.kind === 'audio' && (audio === 'none' || frames === 1)) role = '対象外';
    if (ref.enabled && flModes.includes(mode) && ref.kind !== 'audio') {
      role = '対象外';
      if (ref.kind === 'picture' && mode !== 'T2VA') {
        index++;
        if (index === 1) role = 'First';
        if (index === 2 && mode === 'FL2VA') role = 'Last';
      }
    }
    return { ...ref, role, enabled: ref.enabled && role !== '対象外' };
  });
}
export function numbered(refs, params = {}) {
  const counts = { picture: 0, video: 0 };
  const enabled = refs.filter((r) => r.enabled);
  const videos = enabled.filter((r) => r.kind === 'video');
  const singles = enabled.filter((r) => r.kind === 'audio');
  const audio =
    params.audio !== 'none' &&
    params.frames !== 1 &&
    !/^(1|true|on|yes)$/i.test(params.advanced?.remake || '');
  // geometry.cpp attaches a single external forced track in place of the guide's own audio.
  const replaced = params.audio === 'forced' && videos.length === 1 && singles.length === 1;
  const tracks = new Map();
  let index = 0,
    uncertain = false;
  if (audio && !replaced)
    for (const r of videos) {
      if (r.hasAudio === false) continue;
      if (r.hasAudio !== true) uncertain = true;
      tracks.set(r, uncertain ? '' : '<Audio ' + ++index + '>');
    }
  if (audio) for (const r of singles) tracks.set(r, uncertain ? '' : '<Audio ' + ++index + '>');
  return refs.map((r) => {
    const track = tracks.get(r) || '';
    const token = !r.enabled
      ? ''
      : r.kind === 'audio'
        ? track
        : `<${r.kind[0].toUpperCase() + r.kind.slice(1)} ${++counts[r.kind]}>`;
    return {
      ...r,
      token,
      audioToken: r.kind === 'video' ? track : '',
      uncertain: tracks.has(r) && !track,
    };
  });
}
/** @returns {string[]} */
export function referenceTokens(refs, params = {}) {
  return numbered(refs, params)
    .flatMap((r) => [r.token, r.audioToken])
    .filter(Boolean);
}
const durationText = (frames) => (frames / 24).toFixed(2);
export function sceneTemplate({ mode = 'Ref2VA', frames }) {
  if (mode === 'Image') return '';
  const sound = 'overall_soundscape:\n\n\nnon_diegetic_music:\n\n';
  if (!flModes.includes(mode))
    return (
      ['subject_definitions', 'summary', 'retention_analysis', 'detailed_description']
        .map((key) => key + ':\n\n\n')
        .join('') + sound
    );
  const body = 'integrated_multimodal_description: [Shot 1] \n\n' + sound;
  if (mode === 'I2VA')
    return (
      'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.\n\n' +
      body
    );
  if (mode === 'FL2VA')
    return (
      `How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot 1) aligns with the ${durationText(frames)}-second mark of the target video.\n\n` +
      body
    );
  return body;
}
export function switchTemplate(original, previous, next) {
  if (original === sceneTemplate(previous) || (!original.trim() && previous.mode !== next.mode))
    return sceneTemplate(next);
  return original;
}
export function promptContext(params, refs) {
  const mode = params.mode ?? 'Ref2VA';
  const [width, height] = params.size.split('x').map(Number);
  const references = numbered(modeRefs(refs, mode, params.audio, params.frames), params)
    .filter((r) => r.enabled)
    .map((r) =>
      r.uncertain
        ? (r.token + ' (audio index unknown)').trim()
        : r.role
          ? `${r.token} (${r.role})`
          : [r.token, r.audioToken].filter(Boolean).join(' + '),
    )
    .join(', ');
  return {
    mode,
    width,
    height,
    aspect_ratio: params.aspectRatio || `${width}:${height}`,
    frames: params.frames,
    duration: durationText(params.frames),
    audio: params.audio,
    references: references || 'none',
  };
}
export function refWarnings(prompt, refs, params = {}) {
  const tokens = new Set(referenceTokens(refs, params));
  const unknown = numbered(refs, params).some((r) => r.uncertain);
  const used = [...prompt.matchAll(/<(?:Picture|Video|Audio) \d+>/g)].map((m) => m[0]);
  const warnings = [...new Set(used.filter((t) => !tokens.has(t)))].map((t) =>
    unknown && t.startsWith('<Audio ') ? tr('unknownToken', t) : tr('noToken', t),
  );
  if (tokens.size && !used.length) warnings.push(tr('unused'));
  return warnings;
}
export function buildRequest(prompt, p, refs, media = [], preset = {}) {
  if (p.mode === 'Image') p = workspaceParams(p, true);
  p = scheduledParams(p, preset);
  if (!prompt.trim()) throw new Error(tr('emptyPrompt'));
  const match = /^(\d+)x(\d+)$/.exec(p.size);
  if (!match || match.slice(1).some((v) => +v < 32 || +v % 32))
    throw new Error(tr('invalidMultiple'));
  validSeed(p.seed);
  if (!Number.isInteger(p.frames) || p.frames < 1) throw new Error(tr('invalidFrames'));
  const options = [];
  if (flModes.includes(p.mode)) {
    const needed = { T2VA: 0, I2VA: 1, FL2VA: 2 }[p.mode];
    if (media.filter((r) => r.enabled && r.kind === 'picture').length !== needed)
      throw new Error(tr('needImages', p.mode, needed));
    if (needed && p.frames < 5) throw new Error(tr('keyframes'));
    if (needed) options.push(needed === 1 ? 'pins=0' : `pins=0,${p.frames - 1}`);
  }
  if (p.spark !== undefined) options.push(`spark=${p.spark ? 'on' : 'off'}`);
  for (const [field, key] of [
    ['sheetMegapixels', 'sheet-megapixels'],
    ['guideMegapixels', 'guide-megapixels'],
  ]) {
    if (p[field] !== undefined) {
      if (!Number.isFinite(p[field]) || p[field] <= 0) throw new Error(tr('positive', key));
      options.push(`${key}=${p[field]}`);
    }
  }
  for (const [key, val] of Object.entries(p.advanced || {})) {
    if (p.mode === 'Image' && !imageKeys.includes(key)) continue;
    if (key === 'pins' && flModes.includes(p.mode)) continue;
    if (!advancedKeys.includes(key)) throw new Error(tr('unknownParam', key));
    if (String(val).trim()) options.push(`${key}=${val}`);
  }
  const result = {
    prompt,
    size: p.size,
    frames: p.frames,
    seed: p.seed,
    audio: p.audio,
    refs,
    options,
  };
  if (p.mode === 'Image') {
    delete result.frames;
    delete result.audio;
    result.output_format = 'png';
    result.response_format = 'url';
  }
  if (p.model) result.model = p.model;
  if (p.promptNeg) result.prompt_neg = p.promptNeg;
  for (const key of p.advanced?.knots?.trim() ? ['cfg', 'sampler'] : ['steps', 'cfg', 'sampler'])
    if (p[key] !== undefined && p[key] !== '') result[key] = p[key];
  return result;
}
export function requestPreview(payload) {
  const preview = JSON.parse(
    JSON.stringify({
      ...payload,
      refs: payload.refs.map((ref) => {
        if (typeof ref !== 'string' || !ref.startsWith('data:')) return ref;
        const comma = ref.indexOf(',');
        return comma < 0 ? tr('omitted') : ref.slice(0, comma + 1) + tr('omitted');
      }),
    }),
  );
  if (payload.output_format === 'png') {
    if (preview.refs.length) preview.image = preview.refs;
    delete preview.refs;
  }
  return preview;
}
export function matchRefs(metadata, current) {
  return metadata.map((m) => {
    const ref = current.find(
      (r) =>
        r.id === m.id ||
        (r.name === m.name &&
          r.kind === m.kind &&
          r.file.size === m.bytes &&
          r.file.lastModified === m.lastModified),
    );
    return ref ? { ...ref, enabled: m.enabled } : null;
  });
}
