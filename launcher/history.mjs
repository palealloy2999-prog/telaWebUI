import { isPendingJob } from '../shared/job-state.mjs';
import { InputError } from '../shared/input-error.mjs';
import path from 'node:path';
import { atomicJson } from './core.mjs';
import { readUserJson } from './user-data.mjs';
import {
  defaultHistoryLimits,
  historyLimits,
  historyKind,
  retainJobs,
} from '../shared/history.mjs';

export function validateLegacyHistory(records, existing) {
  if (!Array.isArray(records)) throw new InputError('Invalid history');
  const ids = new Set(),
    previous = new Map(existing.map((j) => [j.localId, j]));
  for (const job of records) {
    const id = job?.localId,
      old = previous.get(id),
      kind = historyKind(job);
    if (
      !kind ||
      typeof id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(id) ||
      ids.has(id) ||
      typeof job.prompt !== 'string' ||
      !Array.isArray(job.refs) ||
      !job.params ||
      typeof job.params.size !== 'string' ||
      !Number.isInteger(job.params.frames) ||
      job.params.frames < 1 ||
      !Number.isSafeInteger(job.params.seed) ||
      job.params.seed < 0 ||
      (kind === 'image' && job.params.frames !== 1) ||
      (job.preset !== undefined &&
        (!job.preset || typeof job.preset !== 'object' || Array.isArray(job.preset))) ||
      job.managed ||
      old?.managed ||
      (old && historyKind(old) !== kind) ||
      !['queued', 'submitting', 'in_progress', 'completed', 'failed', 'cancelled'].includes(
        job.status,
      ) ||
      job.refs.some(
        (r) =>
          !r ||
          !['picture', 'audio', 'video'].includes(r.kind) ||
          (kind === 'image' && r.kind !== 'picture'),
      ) ||
      Array.isArray(job.params) ||
      job.preset?.extraFlags?.length
    )
      throw new InputError('Invalid legacy history');
    ids.add(id);
  }
}

export async function createHistory(userDir, queue, savedArtifacts, log) {
  const limitsFile = 'history-limits.json';
  const videoFile = 'history.json',
    imageFile = 'image-history.json';
  const read = (name) => readUserJson(userDir, name, { log });
  const save = (name, value) => atomicJson(path.join(userDir, name), value);
  let limits =
    (await readUserJson(userDir, limitsFile, { log, validate: historyLimits })) ??
    defaultHistoryLimits;
  let videos = await read(videoFile),
    images = await read(imageFile);
  let writes = Promise.resolve();

  function merge(records, live) {
    const byId = new Map(records.map((j) => [j.localId, j]));
    for (const job of queue.list({ includeKeys: true })) byId.set(job.localId, job);
    const ordered = [...byId.values()].sort((a, b) => b.createdAt - a.createdAt);
    return retainJobs(ordered, limits, live);
  }

  function write(records, settings) {
    writes = writes
      .catch(() => {})
      .then(async () => {
        if (records !== undefined)
          validateLegacyHistory(records, [...(videos ?? []), ...(images ?? []), ...queue.list()]);
        if (settings) {
          const next = historyLimits(settings);
          await save(limitsFile, next);
          limits = next;
        }
        const previous = [...(videos ?? []), ...(images ?? [])];
        const source =
          records && videos !== null
            ? [...records.filter((j) => !j.managed), ...previous.filter((j) => j.managed)]
            : (records ?? previous);
        const next = merge(source, false);
        const v = next.filter((j) => historyKind(j) === 'video');
        const i = next.filter((j) => historyKind(j) === 'image');
        // Write images first so a migration interrupted before trimming history.json is repeatable.
        if (JSON.stringify(images) !== JSON.stringify(i)) {
          await save(imageFile, i);
          images = i;
        }
        if (JSON.stringify(videos) !== JSON.stringify(v)) {
          await save(videoFile, v);
          videos = v;
        }
        const live = merge(next, true);
        const ids = new Set(live.map((j) => j.localId));
        // The current result remains saveable at zero, but raising the limit must not restore it.
        const excluded = new Set(
          live
            .filter((j) => !isPendingJob(j) && limits[historyKind(j)] === 0)
            .map((j) => j.localId),
        );
        queue.retain(ids, excluded);
        await savedArtifacts.retain(ids);
      });
    return writes;
  }

  if (videos !== null || images !== null) {
    // A save in progress at shutdown cannot finish in a new launcher.
    for (const j of [...(videos ?? []), ...(images ?? [])]) {
      if (j.status === 'completed' && isPendingJob(j)) {
        j.finishing = false;
        j.browserSavePending = false;
        j.saveError = 'WebUIの終了により保存が中断されました';
      }
    }
    await write();
  }
  return {
    write,
    flush: () => writes,
    limits: () => limits,
    retainedVideos: () => videos ?? [],
    list: () =>
      videos === null && images === null && !queue.list().length
        ? null
        : merge([...(videos ?? []), ...(images ?? [])], true),
  };
}
