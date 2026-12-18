import { tr } from './i18n.mjs';
import * as rules from '../../shared/generation.mjs';
import { formDefaults } from '../../shared/generation.mjs';
export { formDefaults, restoreResolution } from '../../shared/generation.mjs';
import * as dimensions from '../../shared/dimensions.mjs';
export {
  aspectRatios,
  megapixelChoices,
  imageMegapixelChoices,
  validWorkspaceResolution,
} from '../../shared/dimensions.mjs';
export const resolutionFor = (ratio, mp) => dimensions.resolutionFor(ratio, mp, tr('invalidSize'));
export const framesForSeconds = (seconds) =>
  dimensions.framesForSeconds(seconds, tr('invalidSeconds'));
export const seedWarning = () => tr('zeroSeed');
export const validSeed = (seed) => rules.validSeed(seed, seedWarning(), tr('invalidSeed'));
export const schedule = (params, preset = {}) => rules.schedule(params, preset, tr('invalidKnots'));
export const scheduledParams = (params, preset = {}) =>
  rules.scheduledParams(params, preset, tr('invalidKnots'));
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

// tela v0.5.24 serve/http.cpp relay_progress reports integer percentages only.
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
