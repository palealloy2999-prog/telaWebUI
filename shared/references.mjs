import { flModes } from './workspace.mjs';
/**
 * @template { { enabled: boolean, kind: string } } T
 * @param {T[]} refs
 * @param {string | undefined} mode
 * @returns {(T & {role: string})[]}
 */
export function modeRefs(refs, mode, audio = 'generate', frames = 0) {
  let index = 0;
  return refs.map((ref) => {
    let role = mode === 'Image' && ref.kind !== 'picture' ? '対象外' : '';
    if (ref.enabled && ref.kind === 'audio' && (audio === 'none' || frames === 1)) role = '対象外';
    if (ref.enabled && flModes.includes(mode) && ref.kind !== 'audio') {
      role = '対象外';
      if (ref.kind === 'picture' && mode !== 'T2VA') {
        index++;
        if (index === 1) role = 'First';
        if (index === 2 && mode === 'FL2VA') role = 'Last';
      }
    }
    return { ...ref, role, enabled: ref.enabled && role !== '対象外' };
  });
}
export function numbered(refs, params = {}) {
  const counts = { picture: 0, video: 0 };
  const enabled = refs.filter((r) => r.enabled);
  const videos = enabled.filter((r) => r.kind === 'video');
  const singles = enabled.filter((r) => r.kind === 'audio');
  const audio =
    params.audio !== 'none' &&
    params.frames !== 1 &&
    !/^(1|true|on|yes)$/i.test(params.advanced?.remake || '');
  // geometry.cpp attaches a single external forced track in place of the guide's own audio.
  const replaced = params.audio === 'forced' && videos.length === 1 && singles.length === 1;
  const tracks = new Map();
  let index = 0,
    uncertain = false;
  if (audio && !replaced)
    for (const r of videos) {
      if (r.hasAudio === false) continue;
      if (r.hasAudio !== true) uncertain = true;
      tracks.set(r, uncertain ? '' : '<Audio ' + ++index + '>');
    }
  if (audio) for (const r of singles) tracks.set(r, uncertain ? '' : '<Audio ' + ++index + '>');
  return refs.map((r) => {
    const track = tracks.get(r) || '';
    const token = !r.enabled
      ? ''
      : r.kind === 'audio'
        ? track
        : `<${r.kind[0].toUpperCase() + r.kind.slice(1)} ${++counts[r.kind]}>`;
    return {
      ...r,
      token,
      audioToken: r.kind === 'video' ? track : '',
      uncertain: tracks.has(r) && !track,
    };
  });
}
/** @returns {string[]} */
export function referenceTokens(refs, params = {}) {
  return numbered(refs, params)
    .flatMap((r) => [r.token, r.audioToken])
    .filter(Boolean);
}
