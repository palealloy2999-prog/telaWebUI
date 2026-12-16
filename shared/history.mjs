import { InputError } from './input-error.mjs';
export const defaultHistoryLimits = { video: 5, image: 5 };
import { recordKind as historyKind } from './workspace.mjs';
export { historyKind };
export const pendingJob = (job) =>
  job.finishing ||
  job.browserSavePending ||
  ['queued', 'submitting', 'in_progress'].includes(job.status);

export function historyLimits(value) {
  for (const key of ['video', 'image']) {
    if (!Number.isSafeInteger(value?.[key]) || value[key] < 0)
      throw new InputError('履歴の保持件数は0以上の整数で指定してください');
  }
  return { video: value.video, image: value.image };
}

// Input is newest first. The current job can still be viewed/saved with history disabled.
export function retainJobs(jobs, limits, live = false) {
  const remaining = { ...limits };
  const current = new Set();
  return jobs.filter((job) => {
    const key = historyKind(job);
    if (!key) return false;
    if (pendingJob(job)) return live;
    const latest = !current.has(key);
    current.add(key);
    if (job.status === 'completed' && !job.historyExcluded && remaining[key] > 0) {
      remaining[key]--;
      return true;
    }
    return live && latest;
  });
}
