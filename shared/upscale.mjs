import { InputError } from './input-error.mjs';
export const upscaleScales = [1.5, 2, 2.5, 3, 4];
export const upscaleDefaults = {
  models: 'user/tela-data/models/upscale_models',
  vaes: 'user/tela-data/models/vae',
};

export function upscaleSize(size, scale) {
  return size
    .split('x')
    .map((v) => Math.round(Number(v) * scale) & ~1)
    .join(' × ');
}

// Only filenames cross the generation, queue history and MP4 boundaries.
export function upscaleSelection(value) {
  const file = (name) =>
    typeof name === 'string' && /^[^\\/:=\p{Cc}]+\.safetensors$/iu.test(name);
  if (!file(value?.model) || !file(value?.vae) || !upscaleScales.includes(value.scale))
    throw new InputError('Invalid upscale model, decoder or scale');
  return { model: value.model, vae: value.vae, scale: value.scale };
}
