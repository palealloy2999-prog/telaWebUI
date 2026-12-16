import { recordKind, workspaceParams } from '../../shared/workspace.mjs';
import { restoreResolution } from '../../shared/generation.mjs';
import { tr } from './i18n.mjs';

export function matchRefs(metadata, current) {
  const available = new Set(current);
  const matches = metadata.map(() => null);
  // Reserve exact identifiers before fallback matches consume them.
  for (const byId of [true, false])
    metadata.forEach((m, i) => {
      if (matches[i]) return;
      const ref = Array.from(available).find(
        (r) =>
          r.kind === m.kind &&
          (byId
            ? !!m.id && r.id === m.id
            : r.name === m.name &&
              r.file.size === m.bytes &&
              r.file.lastModified === m.lastModified),
      );
      if (ref) {
        available.delete(ref);
        matches[i] = { ...ref, enabled: m.enabled };
      }
    });
  return matches;
}

export function prepareRestore(source, current, image, history, metadataDefaults, acceptMissing) {
  const target = image ? 'image' : 'video';
  if (
    recordKind(source) !== target ||
    !source.params ||
    typeof source.prompt !== 'string' ||
    !Array.isArray(source.refs) ||
    (image && source.refs.some((r) => r.kind !== 'picture'))
  )
    throw Error(tr('loadPreset'));
  const matches = matchRefs(source.refs, current);
  const absent = source.refs.filter((r, i) => r.enabled && !matches[i]);
  if (absent.length && !acceptMissing?.(absent))
    throw Error(tr('missingFiles', absent.map((r) => r.name).join(', ')));
  const matched = matches.filter(Boolean);
  const ids = new Set(matched.map((r) => r.id));
  const params = restoreResolution(
    workspaceParams(structuredClone(source.params), image),
    image,
    history,
  );
  return {
    params: metadataDefaults
      ? {
          ...metadataDefaults,
          aspectRatio: undefined,
          megapixels: undefined,
          ...params,
          seedMode: 'fix',
        }
      : params,
    preset: source.preset && { ...structuredClone(source.preset), type: target },
    draft: source.draft ?? { original: source.prompt, output: '', useLlm: false },
    absent,
    matched,
    items: [
      ...matched,
      ...current.filter((r) => !ids.has(r.id)).map((r) => ({ ...r, enabled: false })),
    ],
  };
}
