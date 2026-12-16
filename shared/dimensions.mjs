import { InputError } from './input-error.mjs';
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

export function resolutionFor(ratio, megapixels, invalid = 'invalidSize') {
  const [a, b] = ratio.split(':').map(Number);
  if (!(a > 0 && b > 0 && Number.isFinite(megapixels) && megapixels > 0)) throw new InputError(invalid);
  const width = Math.max(32, Math.round(Math.sqrt((megapixels * 1e6 * a) / b) / 32) * 32);
  const height = Math.max(32, Math.round(Math.sqrt((megapixels * 1e6 * b) / a) / 32) * 32);
  return `${width}x${height}`;
}
export function framesForSeconds(seconds, invalid = 'invalidSeconds') {
  if (!Number.isFinite(seconds) || seconds < 0) throw new InputError(invalid);
  const frames = Math.max(5, Math.round(seconds * 24));
  return frames + ((5 - (frames % 17) + 17) % 17);
}
