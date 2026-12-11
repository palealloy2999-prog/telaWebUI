import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
async function queryGpu() {
  const { stdout } = await run(
    'nvidia-smi',
    ['--id=0', '--query-gpu=memory.used,memory.total', '--format=csv,noheader,nounits'],
    { windowsHide: true, timeout: 2500, maxBuffer: 4096 },
  );
  return stdout;
}

export function createGpuMemoryReader(query = queryGpu) {
  let cached = null,
    checkedAt = 0,
    pending = null;
  return async () => {
    if (pending) return pending;
    if (Date.now() - checkedAt < 3000) return cached;
    pending = (async () => {
      try {
        const fields = (await query())
          .trim()
          .split(',')
          .map((v) => Number(v.trim()));
        const [usedMiB, totalMiB] = fields;
        cached =
          fields.length === 2 &&
          fields.every(Number.isFinite) &&
          usedMiB >= 0 &&
          totalMiB > 0 &&
          usedMiB <= totalMiB
            ? { usedMiB, totalMiB }
            : null;
      } catch {
        cached = null;
      }
      checkedAt = Date.now();
      return cached;
    })().finally(() => {
      pending = null;
    });
    return pending;
  };
}
