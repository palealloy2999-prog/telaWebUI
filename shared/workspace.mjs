import { InputError } from './input-error.mjs';
import { framesForSeconds } from './dimensions.mjs';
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
    if (params.mode !== 'Image') return { ...params };
    params = { ...params };
    delete params.sheetMegapixels;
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

export const flModes = ['T2VA', 'I2VA', 'FL2VA'];
export const generationModes = [...flModes, 'Ref2VA'];

export const defaultsFor = (image) =>
  image ? { aspectRatio: '1:1', megapixels: 4 } : { aspectRatio: '16:9', megapixels: 0.6 };
export function assertMode(mode) {
  if (mode !== undefined && mode !== 'Image' && !generationModes.includes(mode))
    throw new InputError('Invalid generation mode');
}
// Historical records may lack either discriminator. Never guess from pixel size or checkpoint.
export function recordKind(record) {
  if (!record || typeof record !== 'object') return null;
  const mode = record.params?.mode,
    type = record.preset?.type;
  if (type !== undefined && type !== 'video' && type !== 'image') return null;
  if (mode !== undefined && mode !== 'Image' && !generationModes.includes(mode)) return null;
  if (type !== undefined && mode !== undefined && (type === 'image') !== (mode === 'Image'))
    return null;
  return type === 'image' || mode === 'Image' ? 'image' : 'video';
}
export function assertKind(params, preset, expected) {
  if (!params || !preset || typeof params !== 'object' || Array.isArray(params))
    throw new InputError('Missing generation settings');
  const kind = recordKind({ params, preset });
  if (
    !kind ||
    (kind === 'image') !== (preset.type === 'image') ||
    (kind === 'image') !== (params.mode === 'Image') ||
    (expected !== undefined && expected !== kind) ||
    (kind === 'image' &&
      (params.frames !== 1 ||
        params.upscale ||
        (params.audio !== undefined && params.audio !== 'none')))
  )
    throw new InputError('生成モードとプリセットの種類が一致しません');
  return kind;
}
