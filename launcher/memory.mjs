import path from 'node:path';
import { execFile } from 'node:child_process';
import { cpus } from 'node:os';
import { promisify } from 'node:util';

export function createCpuUsageReader(sample = cpus, now = Date.now) {
  let previous;
  let cached;
  return () => {
    const at = now();
    if (previous && at - previous.at < 500) return cached;
    const cores = sample();
    let idle = 0,
      total = 0;
    for (const { times } of cores) {
      idle += times.idle;
      total += times.user + times.nice + times.sys + times.idle + times.irq;
    }
    const last = previous;
    previous = { at, count: cores.length, idle, total };
    cached = undefined;
    if (last && last.count === cores.length) {
      const elapsed = total - last.total;
      const resting = idle - last.idle;
      if (elapsed > 0 && resting >= 0 && resting <= elapsed)
        cached = (100 * (elapsed - resting)) / elapsed;
    }
    return cached;
  };
}

const run = promisify(execFile);
async function queryGpu() {
  const { stdout } = await run(
    process.platform === 'win32'
      ? path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'nvidia-smi.exe')
      : 'nvidia-smi',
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
