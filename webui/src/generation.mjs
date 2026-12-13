export const aspectRatios = [
  ['1:1', 'square'],
  ['3:4', 'portrait'],
  ['5:8', 'portrait'],
  ['9:16', 'portrait'],
  ['9:21', 'portrait'],
  ['4:3', 'landscape'],
  ['3:2', 'landscape'],
  ['16:9', 'landscape'],
  ['21:9', 'landscape'],
];
export const megapixelChoices = [
  0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 0.97, 1, 1.2, 1.5, 1.8, 2, 2.2, 2.5, 2.8, 3,
];
export function formDefaults(defaults = {}, fallback = {}) {
  return {
    steps: defaults.steps ?? fallback.steps ?? 4,
    cfg: defaults.cfg ?? fallback.cfg ?? 0,
    sampler: defaults.sampler || fallback.sampler || 'lcm',
  };
}
export function resolutionFor(ratio, megapixels) {
  const [a, b] = ratio.split(':').map(Number);
  if (!(a > 0 && b > 0 && Number.isFinite(megapixels) && megapixels > 0))
    throw new Error('比率とMpxが不正です');
  const width = Math.max(32, Math.round(Math.sqrt((megapixels * 1e6 * a) / b) / 32) * 32);
  const height = Math.max(32, Math.round(Math.sqrt((megapixels * 1e6 * b) / a) / 32) * 32);
  return `${width}x${height}`;
}
export function framesForSeconds(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0)
    throw new Error('秒数は0以上の数値で指定してください');
  const frames = Math.max(5, Math.round(seconds * 24));
  return frames + ((5 - (frames % 17) + 17) % 17);
}
export const seedWarning =
  'Seed 0はtelaが乱数に置き換えるため再現できません。正の整数を指定してください。';
export function validSeed(seed) {
  if (seed === 0) throw new Error(seedWarning);
  if (!Number.isSafeInteger(seed) || seed < 1) throw new Error('Seedは正の整数で指定してください');
  return seed;
}
export function nextSeed(seed, mode, random = () => crypto.getRandomValues(new Uint32Array(1))[0]) {
  if (mode === 'random') return validSeed(random() || 1);
  if (mode === 'fix') return validSeed(seed);
  if (seed !== 0) validSeed(seed);
  if (mode === 'increment') return seed >= 4294967295 ? 1 : seed + 1;
  if (mode === 'decrement') return seed <= 1 ? 4294967295 : seed - 1;
  return validSeed(seed);
}

export function submissionParams(params, defaults, replay = false) {
  if (replay) {
    validSeed(params.seed);
    return structuredClone(params);
  }
  return {
    ...params,
    ...formDefaults(params, defaults),
    seed: nextSeed(params.seed, params.seedMode || 'fix'),
  };
}

export function schedule(params, preset = {}) {
  const flags = preset?.extraFlags || [];
  let startup = '';
  for (const [i, flag] of flags.entries()) {
    if (/^--steps(?:=|$)/.test(flag)) startup = '';
    if (/^--knots(?:=|$)/.test(flag)) startup = flag === '--knots' ? flags[i + 1] : flag.slice(8);
  }
  const knots = [
    params.advanced?.knots,
    preset?.defaults?.advanced?.knots,
    preset?.defaults?.knots,
    startup,
  ]
    .find((v) => typeof v === 'string' && v.trim())
    ?.split(',')
    .map((v) => v.trim())
    .join(',');
  if (!knots) return { steps: params.steps, knots: '', error: '' };
  const values = knots
    .split(',')
    .map((v) =>
      /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(v) ? Math.fround(Number(v)) : NaN,
    );
  if (
    values.length < 2 ||
    values.some((v, i) => !Number.isFinite(v) || v < 0 || v > 1 || (i > 0 && v >= values[i - 1]))
  )
    return {
      steps: undefined,
      knots,
      error: 'knotsは0～1の値を大きい順に2つ以上、重複なく指定してください',
    };
  return { steps: values.length - 1, knots, error: '' };
}
export function scheduledParams(params, preset = {}) {
  const { steps, knots, error } = schedule(params, preset);
  if (error) throw new Error(error);
  return knots ? { ...params, steps, advanced: { ...params.advanced, knots } } : params;
}
export function formatSeconds(seconds) {
  return typeof seconds === 'number' && Number.isFinite(seconds)
    ? `${Math.max(0, seconds).toFixed(1)}秒`
    : '算出中';
}
export function remainingSeconds(elapsed, progress) {
  return progress > 0 && progress < 100 && elapsed >= 0
    ? (elapsed * (100 - progress)) / progress
    : undefined;
}
