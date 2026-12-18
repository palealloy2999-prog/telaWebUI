import { readModelHeader } from './model-format.mjs';
import { resolveAsset } from './core.mjs';

// Pinned tela 0.5.24: engine/options.h, h3/options.h, h3/pipeline.cpp.
export function inferGenerationDefaults(header, flags = []) {
  const keys = Object.keys(header);
  const h3 = keys.some((key) => /blocks\.0\.attn\.qkv_proj\.(weight|q_weight)$/.test(key));
  if (!h3 || flags.some((flag) => /^--(?:preset|reset)(?:=|$)/.test(flag)))
    return { steps: null, cfg: null, sampler: null };
  const specialHead =
    keys.some((key) => /basis_proj/.test(key)) ||
    /"pdd_steps"\s*:\s*(?:[2-9]|\d{2,})/.test(header.__metadata__?.config || '');
  const result = {
    steps: specialHead ? null : 6,
    cfg: specialHead ? 1 : 0,
    sampler: specialHead ? 'euler' : 'lcm',
  };
  let explicitSteps = false;
  for (let i = 0; i < flags.length; i++) {
    const match = /^--(steps|cfg|sampler|knots)(?:=(.*))?$/.exec(flags[i]);
    if (!match) continue;
    const value = match[2] ?? flags[++i];
    if (match[1] === 'sampler') result.sampler = value;
    else if (match[1] === 'knots') {
      result.steps = String(value).split(',').length - 1;
      explicitSteps = true;
    } else {
      result[match[1]] = Number(value);
      if (match[1] === 'steps') explicitSteps = true;
    }
  }
  if (result.sampler === 'piflow' && (!explicitSteps || result.steps === 0)) result.steps = 4;
  else if (result.steps === 0) result.steps = specialHead ? null : 6;
  return result;
}
export async function generationDefaults(config, root, preset, model = '') {
  if (!preset) return { steps: null, cfg: null, sampler: null, model: null };
  const name = model || preset.checkpoint;
  const header = await readModelHeader(await resolveAsset(config, root, 'diffusion_models', name));
  return { ...inferGenerationDefaults(header, preset.extraFlags), model: preset.checkpoint };
}
