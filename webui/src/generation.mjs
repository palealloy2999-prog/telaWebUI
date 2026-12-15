import { tr } from './i18n.mjs';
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
export const imageMegapixelChoices = [2, 3, 4, 4.194304, 6, 8, 10, 12, 14, 16, 16.777216];

export function validWorkspaceResolution(params, image) {
  // Older metadata may carry only an exact pixel size.
  if (params.megapixels == null) return true;
  if (!(image ? imageMegapixelChoices : megapixelChoices).includes(params.megapixels)) return false;
  if (!params.aspectRatio || !params.size) return true;
  return (
    aspectRatios.some(([ratio]) => ratio === params.aspectRatio) &&
    params.size === resolutionFor(params.aspectRatio, params.megapixels)
  );
}

/** @param {Array<{status:string, preset?:{type?:string}, createdAt:number, params:any}>} history */
export function restoreResolution(params, image, history = []) {
  if (validWorkspaceResolution(params, image)) return params;
  // When only the cached dimensions are stale, retain this tab's valid controls.
  if (
    params.megapixels != null &&
    aspectRatios.some(([ratio]) => ratio === params.aspectRatio) &&
    validWorkspaceResolution({ megapixels: params.megapixels }, image)
  ) {
    return { ...params, size: resolutionFor(params.aspectRatio, params.megapixels) };
  }
  const previous = history
    .filter(
      (job) =>
        job.status === 'completed' &&
        (job.preset?.type === 'image') === image &&
        (job.params?.mode === 'Image') === image &&
        job.params?.megapixels != null &&
        validWorkspaceResolution(job.params, image) &&
        aspectRatios.some(([ratio]) => ratio === job.params.aspectRatio),
    )
    .sort((a, b) => b.createdAt - a.createdAt)[0]?.params;
  const aspectRatio = previous?.aspectRatio ?? (image ? '1:1' : '16:9');
  const megapixels = previous?.megapixels ?? (image ? 4 : 0.6);
  return { ...params, aspectRatio, megapixels, size: resolutionFor(aspectRatio, megapixels) };
}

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
    throw new Error(tr('invalidSize'));
  const width = Math.max(32, Math.round(Math.sqrt((megapixels * 1e6 * a) / b) / 32) * 32);
  const height = Math.max(32, Math.round(Math.sqrt((megapixels * 1e6 * b) / a) / 32) * 32);
  return `${width}x${height}`;
}
export function framesForSeconds(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error(tr('invalidSeconds'));
  const frames = Math.max(5, Math.round(seconds * 24));
  return frames + ((5 - (frames % 17) + 17) % 17);
}
export const seedWarning = () => tr('zeroSeed');
export function validSeed(seed) {
  if (seed === 0) throw new Error(seedWarning());
  if (!Number.isSafeInteger(seed) || seed < 1) throw new Error(tr('invalidSeed'));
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
    ...(params.mode === 'Image' ? { steps: params.steps } : {}),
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
      error: tr('invalidKnots'),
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
    ? `${Math.max(0, seconds).toFixed(1)}${tr('seconds')}`
    : tr('calculating');
}
export function remainingSeconds(elapsed, progress) {
  return progress > 0 && progress < 100 && elapsed >= 0
    ? (elapsed * (100 - progress)) / progress
    : undefined;
}

// relay_progress only forwards increases. The base render reaches 99 before upscale.
export function isUpscaling({ status, progress, params }) {
  if (status !== 'in_progress' || progress !== 99) return false;
  const legacy = params.advanced?.upscaler?.trim();
  return !!params.upscale || (!!legacy && !/^(off|none)$/i.test(legacy));
}

// tela v0.5.19 serve/http.cpp relay_progress reports integer percentages only.
export function generationStage(progress, steps) {
  if (!Number.isFinite(progress) || progress < 1) return tr('generating');
  if (progress < 5) return tr('preparing');
  if (progress < 15) return tr('encoding');
  if (progress < 18) return tr('beforeSample');
  if (progress < 86) {
    if (!Number.isSafeInteger(steps) || steps < 1) return tr('sampling');
    // Invert floor(67 * fraction), advancing at each rounded-down boundary.
    const step =
      progress === 18 ? 1 : Math.min(steps, Math.ceil(((progress - 18 + 1) * steps) / 67));
    return `${tr('sampling')} Step ${step} / ${steps}`;
  }
  if (progress < 95) return tr('decoding');
  if (progress < 99) return tr('writing');
  return progress < 100 ? tr('finishing') : tr('complete');
}

export function timingRows(tela) {
  const labels = {
    encode_ms: tr('encode'),
    dit_ms: tr('dit'),
    decode_ms: tr('decode'),
    io_ms: tr('io'),
    wall_ms: tr('wall'),
    cache_hit: tr('cache'),
  };
  const rows = [];
  for (const [key, label] of Object.entries(labels)) {
    const value = tela[key];
    if (key === 'cache_hit') {
      if (typeof value === 'boolean') rows.push([label, value ? tr('yes') : tr('none')]);
    } else if (Number.isFinite(value) && value >= 0) {
      rows.push([label, (value / 1000).toFixed(3) + tr('seconds')]);
    }
  }
  return rows;
}
