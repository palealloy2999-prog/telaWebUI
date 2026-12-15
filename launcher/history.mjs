import path from 'node:path';
import { atomicJson } from './core.mjs';
import { readUserJson } from './user-data.mjs';
import {
  defaultHistoryLimits,
  historyLimits,
  historyKind,
  retainJobs,
  pendingJob,
} from '../shared/history.mjs';

export async function createHistory(userDir, queue, savedVideos) {
  const limitsFile = 'history-limits.json';
  const videoFile = 'history.json',
    imageFile = 'image-history.json';
  const read = (name) => readUserJson(userDir, name);
  const save = (name, value) => atomicJson(path.join(userDir, name), value);
  let limits = historyLimits((await read(limitsFile)) ?? defaultHistoryLimits);
  let videos = await read(videoFile),
    images = await read(imageFile);
  let writes = Promise.resolve();

  function merge(records, live) {
    const byId = new Map(records.map((j) => [j.localId, j]));
    for (const job of queue.list()) byId.set(job.localId, job);
    const ordered = [...byId.values()].sort((a, b) => b.createdAt - a.createdAt);
    return retainJobs(ordered, limits, live);
  }

  function write(records, settings) {
    writes = writes
      .catch(() => {})
      .then(async () => {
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
          live.filter((j) => !pendingJob(j) && limits[historyKind(j)] === 0).map((j) => j.localId),
        );
        queue.retain(ids, excluded);
        await savedVideos.retain(ids);
      });
    return writes;
  }

  if (videos !== null || images !== null) {
    // A save in progress at shutdown cannot finish in a new launcher.
    for (const j of [...(videos ?? []), ...(images ?? [])]) {
      if (j.status === 'completed' && pendingJob(j)) {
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
    list: () =>
      videos === null && images === null && !queue.list().length
        ? null
        : merge([...(videos ?? []), ...(images ?? [])], true),
  };
}
