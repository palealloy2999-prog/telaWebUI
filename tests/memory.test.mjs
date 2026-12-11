import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGpuMemoryReader } from '../launcher/memory.mjs';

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
