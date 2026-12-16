import { tr } from './i18n.mjs';
import { scheduledParams, validSeed } from './generation.mjs';
import {
  imageKeys,
  advancedKeys,
  workspaceParams,
  flModes,
  assertMode,
} from '../../shared/workspace.mjs';
import { requestPreview as preview } from '../../shared/preview.mjs';
export {
  imageKeys,
  advancedKeys,
  workspaceParams,
  generationModes,
} from '../../shared/workspace.mjs';
export { modeRefs, numbered, referenceTokens } from '../../shared/references.mjs';
export { sceneTemplate, switchTemplate, promptContext, refWarnings } from './prompts.mjs';
export { matchRefs } from './restore.mjs';
export const requestPreview = (payload) => preview(payload, tr('omitted'));
export function buildRequest(prompt, p, refs, media = [], preset = {}) {
  return assembleRequest(prompt, scheduledParams(p, preset), refs, media);
}
export function assembleRequest(prompt, p, refs, media) {
  assertMode(p.mode);
  if (p.mode === 'Image') p = workspaceParams(p, true);
  if (!prompt.trim()) throw new Error(tr('emptyPrompt'));
  const match = /^(\d+)x(\d+)$/.exec(p.size);
  if (!match || match.slice(1).some((v) => +v < 32 || +v % 32))
    throw new Error(tr('invalidMultiple'));
  validSeed(p.seed);
  if (!Number.isInteger(p.frames) || p.frames < 1) throw new Error(tr('invalidFrames'));
  const options = [];
  if (flModes.includes(p.mode)) {
    const needed = { T2VA: 0, I2VA: 1, FL2VA: 2 }[p.mode];
    if (media.filter((r) => r.enabled && r.kind === 'picture').length !== needed)
      throw new Error(tr('needImages', p.mode, needed));
    if (needed && p.frames < 5) throw new Error(tr('keyframes'));
    if (needed) options.push(needed === 1 ? 'pins=0' : `pins=0,${p.frames - 1}`);
  }
  if (p.spark !== undefined) options.push(`spark=${p.spark ? 'on' : 'off'}`);
  for (const [field, key] of [
    ['sheetMegapixels', 'sheet-megapixels'],
    ['guideMegapixels', 'guide-megapixels'],
  ]) {
    if (p[field] !== undefined) {
      if (!Number.isFinite(p[field]) || p[field] <= 0) throw new Error(tr('positive', key));
      options.push(`${key}=${p[field]}`);
    }
  }
  for (const [key, val] of Object.entries(p.advanced || {})) {
    if (p.mode === 'Image' && !imageKeys.includes(key)) continue;
    if (key === 'pins' && flModes.includes(p.mode)) continue;
    if (!advancedKeys.includes(key)) throw new Error(tr('unknownParam', key));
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
  if (p.mode === 'Image') {
    delete result.frames;
    delete result.audio;
    result.output_format = 'png';
    result.response_format = 'url';
  }
  if (p.model) result.model = p.model;
  if (p.promptNeg) result.prompt_neg = p.promptNeg;
  for (const key of p.advanced?.knots?.trim() ? ['cfg', 'sampler'] : ['steps', 'cfg', 'sampler'])
    if (p[key] !== undefined && p[key] !== '') result[key] = p[key];
  return result;
}
