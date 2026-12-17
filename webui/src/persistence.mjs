import { tr } from './i18n.mjs';
export function captureGeneration(prompt, params, refs) {
  return {
    version: 1,
    prompt,
    params: structuredClone(params),
    refs: refs.map((ref) => ({
      id: ref.id,
      kind: ref.kind,
      name: ref.name,
      enabled: ref.enabled,
      file: ref.file,
      lastModified: ref.file.lastModified,
      type: ref.file.type,
      sourcePath: ref.sourcePath || ref.file.webkitRelativePath || ref.name,
      storageKey: ref.storageKey,
      width: ref.width,
      height: ref.height,
      durationS: ref.durationS,
    })),
  };
}
export function restoreGenerationRefs(snapshot) {
  if (
    snapshot.version !== 1 ||
    typeof snapshot.prompt !== 'string' ||
    !snapshot.params ||
    typeof snapshot.params.size !== 'string' ||
    !snapshot.params.advanced ||
    !Array.isArray(snapshot.refs) ||
    snapshot.refs.some(
      (ref) =>
        !(ref.file instanceof Blob) ||
        typeof ref.name !== 'string' ||
        !['picture', 'video', 'audio'].includes(ref.kind),
    )
  )
    throw new Error(tr('invalidInput'));
  return snapshot.refs.map((ref) => {
    const file = new File([ref.file], ref.name, { type: ref.type, lastModified: ref.lastModified });
    return {
      id: ref.id,
      kind: ref.kind,
      name: ref.name,
      enabled: ref.enabled,
      file,
      sourcePath: ref.sourcePath,
      storageKey: ref.storageKey,
      width: ref.width,
      height: ref.height,
      durationS: ref.durationS,
      thumbUrl: URL.createObjectURL(file),
    };
  });
}

// Preserve user order even when a large video finishes after a later image.
export async function loadReferences(refs, fetchBlob) {
  const loaded = new Array(refs.length);
  let next = 0;
  async function worker() {
    while (next < refs.length) {
      const index = next++;
      const ref = refs[index];
      try {
        const file = await fetchBlob(ref);
        loaded[index] = { ...ref, file };
      } catch {
        // Missing inputs stay visible to the user and require confirmation before Run.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, refs.length) }, worker));
  return {
    refs: loaded.filter(Boolean),
    missingRefs: refs
      .filter((_, index) => !loaded[index])
      .map((ref) => ({
        id: ref.id,
        kind: ref.kind,
        name: ref.name,
        enabled: ref.enabled,
        bytes: ref.bytes ?? 0,
        lastModified: ref.lastModified,
      })),
  };
}
