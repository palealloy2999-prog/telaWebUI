export function artifactStem(job) {
  const id = job.telaJobId || job.localId;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id))
    throw new Error('ジョブIDが不正です');
  if (
    !Number.isSafeInteger(job.params?.seed) ||
    job.params.seed < 0 ||
    !Number.isFinite(job.createdAt)
  )
    throw new Error('保存パラメータが不正です');
  const date = new Date(job.createdAt);
  if (!Number.isFinite(date.getTime())) throw new Error('生成日時が不正です');
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}_${job.params.seed}_${id.slice(-8)}`;
}
