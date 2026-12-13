import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
async function queryGpu() {
  const { stdout } = await run(
    'nvidia-smi',
    [
      '--id=0',
      '--query-gpu=memory.used,memory.total,utilization.gpu,temperature.gpu',
      '--format=csv,noheader,nounits',
    ],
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
        const [usedMiB, totalMiB, utilization, temperatureC] = (await query())
          .trim()
          .split(',')
          .map((v) => (v.trim() ? Number(v) : NaN));
        const gpu = {};
        if (Number.isFinite(totalMiB) && totalMiB > 0 && usedMiB >= 0 && usedMiB <= totalMiB)
          Object.assign(gpu, { usedMiB, totalMiB });
        if (utilization >= 0 && utilization <= 100) gpu.utilization = utilization;
        if (Number.isFinite(temperatureC)) gpu.temperatureC = temperatureC;
        cached = Object.keys(gpu).length ? gpu : null;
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
