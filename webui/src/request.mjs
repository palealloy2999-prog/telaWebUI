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
const flModes = ['T2VA', 'I2VA', 'FL2VA'];
export const generationModes = [...flModes, 'Ref2VA'];
/**
 * @template { { enabled: boolean, kind: string } } T
 * @param {T[]} refs
 * @param {string | undefined} mode
 * @returns {(T & {role: string})[]}
 */
export function modeRefs(refs, mode) {
  let index = 0;
  return refs.map((ref) => {
    let role = '';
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
export function numbered(refs) {
  const counts = { picture: 0, video: 0, audio: 0 };
  return refs.map((ref) => ({
    ...ref,
    token: ref.enabled
      ? `<${ref.kind[0].toUpperCase() + ref.kind.slice(1)} ${++counts[ref.kind]}>`
      : '',
  }));
}
const durationText = (frames) => (frames / 24).toFixed(2);
export function sceneTemplate({ mode = 'Ref2VA', frames }) {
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
  const references = numbered(modeRefs(refs, mode))
    .filter((r) => r.enabled)
    .map((r) => (r.role ? `${r.token} (${r.role})` : r.token))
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
export function refWarnings(prompt, refs) {
  const tokens = new Set(
    numbered(refs)
      .map((r) => r.token)
      .filter(Boolean),
  );
  const used = [...prompt.matchAll(/<(?:Picture|Video|Audio) \d+>/g)].map((m) => m[0]);
  const warnings = [...new Set(used.filter((t) => !tokens.has(t)))].map(
    (t) => `${t} の有効参照がありません`,
  );
  if (tokens.size && !used.length) warnings.push('有効参照がプロンプト内で参照されていません');
  return warnings;
}
export function buildRequest(prompt, p, refs, media = []) {
  if (!prompt.trim()) throw new Error('プロンプトを入力してください');
  const match = /^(\d+)x(\d+)$/.exec(p.size);
  if (!match || match.slice(1).some((v) => +v < 32 || +v % 32))
    throw new Error('サイズは32の倍数で指定してください');
  if (!Number.isSafeInteger(p.seed) || p.seed < 0)
    throw new Error('seedは0以上の整数で指定してください');
  if (!Number.isInteger(p.frames) || p.frames < 1)
    throw new Error('フレーム数は1以上の整数で指定してください');
  const options = [];
  if (flModes.includes(p.mode)) {
    const needed = { T2VA: 0, I2VA: 1, FL2VA: 2 }[p.mode];
    if (media.filter((r) => r.enabled && r.kind === 'picture').length !== needed)
      throw new Error(`${p.mode}には有効な画像が${needed}枚必要です`);
    if (needed && p.frames < 5) throw new Error('キーフレームには5フレーム以上必要です');
    if (needed) options.push(needed === 1 ? 'pins=0' : `pins=0,${p.frames - 1}`);
  }
  if (p.spark !== undefined) options.push(`spark=${p.spark ? 'on' : 'off'}`);
  for (const [field, key] of [
    ['sheetMegapixels', 'sheet-megapixels'],
    ['guideMegapixels', 'guide-megapixels'],
  ]) {
    if (p[field] !== undefined) {
      if (!Number.isFinite(p[field]) || p[field] <= 0) throw new Error(`${key} は正の数`);
      options.push(`${key}=${p[field]}`);
    }
  }
  for (const [key, val] of Object.entries(p.advanced || {})) {
    if (key === 'pins' && flModes.includes(p.mode)) continue;
    if (!advancedKeys.includes(key)) throw new Error(`未対応の詳細パラメータ: ${key}`);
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
  if (p.model) result.model = p.model;
  if (p.promptNeg) result.prompt_neg = p.promptNeg;
  for (const key of ['steps', 'cfg', 'sampler'])
    if (p[key] !== undefined && p[key] !== '') result[key] = p[key];
  return result;
}
export function requestPreview(payload) {
  return JSON.parse(
    JSON.stringify({
      ...payload,
      refs: payload.refs.map((ref) => {
        if (typeof ref !== 'string' || !ref.startsWith('data:')) return ref;
        const comma = ref.indexOf(',');
        return comma < 0
          ? '[メディアデータ省略]'
          : `${ref.slice(0, comma + 1)}[メディアデータ省略]`;
      }),
    }),
  );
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
