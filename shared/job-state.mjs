// An active job can still be cancelled. Saving keeps the queue occupied after rendering.
export const isRunningJob = (job) => job.status === 'submitting' || job.status === 'in_progress';
export const isActiveJob = (job) => job.status === 'queued' || isRunningJob(job);
export const isSavingJob = (job) => !!(job.finishing || job.browserSavePending);
export const isPendingJob = (job) => isActiveJob(job) || isSavingJob(job);
export const isCancellableJob = (job) => !!job.managed && isActiveJob(job);
export const isHistoryJob = (job) =>
  job.status === 'completed' && !job.historyExcluded && !isPendingJob(job);
