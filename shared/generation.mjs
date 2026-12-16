import { InputError } from './input-error.mjs';
import { recordKind, defaultsFor } from './workspace.mjs';
import { validWorkspaceResolution, aspectRatios, resolutionFor } from './dimensions.mjs';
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
        recordKind(job) === (image ? 'image' : 'video') &&
        job.params?.megapixels != null &&
        validWorkspaceResolution(job.params, image) &&
        aspectRatios.some(([ratio]) => ratio === job.params.aspectRatio),
    )
    .sort((a, b) => b.createdAt - a.createdAt)[0]?.params;
  const aspectRatio = previous?.aspectRatio ?? defaultsFor(image).aspectRatio;
  const megapixels = previous?.megapixels ?? defaultsFor(image).megapixels;
  return { ...params, aspectRatio, megapixels, size: resolutionFor(aspectRatio, megapixels) };
}

export function formDefaults(defaults = {}, fallback = {}) {
  return {
    steps: defaults.steps ?? fallback.steps ?? 4,
    cfg: defaults.cfg ?? fallback.cfg ?? 0,
    sampler: defaults.sampler || fallback.sampler || 'lcm',
  };
}
export function validSeed(seed, zero = 'Seed 0 は乱数になります', invalid = 'Invalid seed') {
  if (seed === 0) throw new InputError(zero);
  if (!Number.isSafeInteger(seed) || seed < 1) throw new InputError(invalid);
  return seed;
}
export function schedule(params, preset = {}, invalid = 'Invalid knots') {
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
      error: invalid,
    };
  return { steps: values.length - 1, knots, error: '' };
}
export function scheduledParams(params, preset = {}, invalid) {
  const { steps, knots, error } = schedule(params, preset, invalid);
  if (error) throw new InputError(error);
  return knots ? { ...params, steps, advanced: { ...params.advanced, knots } } : params;
}
