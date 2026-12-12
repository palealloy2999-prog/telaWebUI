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
export function numbered(refs) {
  const counts = { picture: 0, video: 0, audio: 0 };
  return refs.map((ref) => ({
    ...ref,
    token: ref.enabled
      ? `<${ref.kind[0].toUpperCase() + ref.kind.slice(1)} ${++counts[ref.kind]}>`
      : '',
  }));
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
export function buildRequest(prompt, p, refs) {
  if (!prompt.trim()) throw new Error('プロンプトを入力してください');
  const match = /^(\d+)x(\d+)$/.exec(p.size);
  if (!match || match.slice(1).some((v) => +v < 32 || +v % 32))
    throw new Error('サイズは32の倍数で指定してください');
  if (!Number.isSafeInteger(p.seed) || p.seed < 0)
    throw new Error('seedは0以上の整数で指定してください');
  if (!Number.isInteger(p.frames) || p.frames < 1)
    throw new Error('フレーム数は1以上の整数で指定してください');
  const options = [];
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
