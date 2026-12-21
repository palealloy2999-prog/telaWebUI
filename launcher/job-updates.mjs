import { randomUUID } from 'node:crypto';

// Keep only IDs in the journal. A slow client can always request a fresh snapshot.
export function jobUpdates(entries) {
  const prefix = randomUUID() + ':';
  const ids = [];
  let revision = 0;
  function touch(entry) {
    ids.push(entry.record.localId);
    if (ids.length > 256) ids.shift();
    revision++;
    entry.createdRevision ??= revision;
  }
  function changes(cursor) {
    const since = cursor?.startsWith(prefix) ? Number(cursor.slice(prefix.length)) : -1;
    const reset = !Number.isSafeInteger(since) || since < revision - ids.length || since > revision;
    const records = [],
      patches = [],
      removed = [];
    const changed = reset ? entries.keys() : new Set(ids.slice(ids.length - (revision - since)));
    for (const id of changed) {
      const entry = entries.get(id);
      if (!entry) removed.push(id);
      else if (reset || entry.createdRevision > since) {
        const record = structuredClone(entry.record);
        if (entry.preview) record.livePreview = structuredClone(entry.preview);
        records.push(record);
      } else {
        const patch = { ...entry.record };
        if (entry.preview !== undefined) patch.livePreview = entry.preview;
        for (const key of ['preset', 'params', 'prompt', 'draft', 'refs', 'requestParameters'])
          delete patch[key];
        patches.push(structuredClone(patch));
      }
    }
    return { cursor: prefix + revision, reset, records, patches, removed };
  }
  return { touch, changes };
}
