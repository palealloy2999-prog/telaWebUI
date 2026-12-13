import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCpuUsageReader, createGpuMemoryReader } from '../launcher/memory.mjs';

test('CPU usage measures all cores between samples and shares rapid polls', () => {
  let at = 0;
  const core = (user, idle) => ({ times: { user, idle, sys: 0, nice: 0, irq: 0 } });
  let cores = [core(10, 90), core(30, 70)];
  const read = createCpuUsageReader(
    () => cores,
    () => at,
  );
  assert.equal(read(), undefined);
  at += 1000;
  cores = [core(60, 140), core(30, 170)];
  assert.equal(read(), 25);
  assert.equal(read(), 25);
  at += 1000;
  cores = [core(60, 240), core(30, 270)];
  assert.equal(read(), 0);
  at += 1000;
  cores = [core(160, 240), core(130, 270)];
  assert.equal(read(), 100);
  at += 1000;
  cores = [];
  assert.equal(read(), undefined);
});

test('GPU telemetry keeps available readings when individual sensors are missing', async () => {
  const read = (csv) => createGpuMemoryReader(async () => csv)();
  assert.deepEqual(await read('15547, 16303, 2, 31.88'), {
    usedMiB: 15547,
    totalMiB: 16303,
    utilization: 2,
    temperatureC: 31.88,
  });
  assert.deepEqual(await read('0, 100, 0, N/A'), { usedMiB: 0, totalMiB: 100, utilization: 0 });
  assert.deepEqual(await read('N/A, N/A, 101, 62'), { temperatureC: 62 });
  assert.equal(await read(' , , N/A, [Not Supported]'), null);
});

test('GPU readings parse MiB and share one query across polling clients', async () => {
  let calls = 0;
  const read = createGpuMemoryReader(async () => {
    calls++;
    return '1024, 16384\r\n';
  });
  const values = await Promise.all([read(), read(), read()]);
  assert.equal(calls, 1);
  assert.deepEqual(values[0], { usedMiB: 1024, totalMiB: 16384 });
  await read();
  assert.equal(calls, 1);
});
test('GPU command failure and invalid readings report unavailable', async () => {
  assert.equal(
    await createGpuMemoryReader(async () => {
      throw new Error('not installed');
    })(),
    null,
  );
  for (const output of ['N/A, 16384', '-1, 16384', '32768, 16384', '1, 0', ''])
    assert.equal(await createGpuMemoryReader(async () => output)(), null);
});
