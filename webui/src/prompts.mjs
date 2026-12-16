import { tr } from './i18n.mjs';
import { flModes, assertMode } from '../../shared/workspace.mjs';
import { numbered, modeRefs, referenceTokens } from '../../shared/references.mjs';
const durationText = (frames) => (frames / 24).toFixed(2);
export function sceneTemplate({ mode = 'Ref2VA', frames }) {
  assertMode(mode);
  if (mode === 'Image') return '';
  const sound = 'overall_soundscape:\n\n\nnon_diegetic_music:\n\n';
  if (!flModes.includes(mode))
    return (
      ['subject_definitions', 'summary', 'retention_analysis', 'detailed_description']
        .map((key) => key + ':\n\n\n')
        .join('') + sound
    );
  const body = 'integrated_multimodal_description: [Shot 1] \n\n' + sound;
  if (mode === 'I2VA')
    return (
      'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.\n\n' +
      body
    );
  if (mode === 'FL2VA')
    return (
      `How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot 1) aligns with the ${durationText(frames)}-second mark of the target video.\n\n` +
      body
    );
  return body;
}
export function switchTemplate(original, previous, next) {
  if (original === sceneTemplate(previous) || (!original.trim() && previous.mode !== next.mode))
    return sceneTemplate(next);
  return original;
}
export function promptContext(params, refs) {
  const mode = params.mode ?? 'Ref2VA';
  assertMode(mode);
  const [width, height] = params.size.split('x').map(Number);
  const references = numbered(modeRefs(refs, mode, params.audio, params.frames), params)
    .filter((r) => r.enabled)
    .map((r) =>
      r.uncertain
        ? (r.token + ' (audio index unknown)').trim()
        : r.role
          ? `${r.token} (${r.role})`
          : [r.token, r.audioToken].filter(Boolean).join(' + '),
    )
    .join(', ');
  return {
    mode,
    width,
    height,
    aspect_ratio: params.aspectRatio || `${width}:${height}`,
    frames: params.frames,
    duration: durationText(params.frames),
    audio: params.audio,
    references: references || 'none',
  };
}
export function refWarnings(prompt, refs, params = {}) {
  refs = modeRefs(refs, params.mode, params.audio, params.frames);
  const tokens = new Set(referenceTokens(refs, params));
  const unknown = numbered(refs, params).some((r) => r.uncertain);
  const used = [...prompt.matchAll(/<(?:Picture|Video|Audio) \d+>/g)].map((m) => m[0]);
  const warnings = [...new Set(used.filter((t) => !tokens.has(t)))].map((t) =>
    unknown && t.startsWith('<Audio ') ? tr('unknownToken', t) : tr('noToken', t),
  );
  if (refs.some((r) => r.enabled && !r.role) && tokens.size && !used.length)
    warnings.push(tr('unused'));
  return warnings;
}
