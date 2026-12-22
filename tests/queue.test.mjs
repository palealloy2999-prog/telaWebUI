import http from 'node:http';
import { once } from 'node:events';
import { createNativeClient } from '../launcher/native-client.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createQueue } from '../launcher/queue.mjs';
import { createJobCompletion } from '../launcher/job-completion.mjs';

test('browser save accepts an immediate acknowledgement only for the pending job', async () => {
  const completion = createJobCompletion({});
  const job = { localId: 'one' };
  await completion.finish(job, { autoSave: true }, () => {
    assert.equal(job.browserSavePending, true);
    assert.equal(completion.acknowledge('other', 'other.mp4'), false);
    assert.equal(completion.acknowledge('one', 'one.mp4'), true);
  });
  assert.equal(job.browserSavePending, false);
  assert.equal(completion.acknowledge('one', 'duplicate.mp4'), false);
  assert.equal(job.savedPath, 'one.mp4');
});

test('timeout and shutdown release browser save waits and ignore late notifications', async () => {
  for (const shutdown of [false, true]) {
    const completion = createJobCompletion({ timeoutMs: shutdown ? 60000 : 10 });
    const job = { localId: 'one' };
    const finish = () => completion.finish(job, { autoSave: true }, () => {});
    const waiting = finish();
    if (shutdown) completion.close();
    await waiting;
    assert.match(job.saveError, shutdown ? /終了/ : /確認できません/);
    assert.equal(job.browserSavePending, false);
    assert.equal(completion.acknowledge('one', 'late.png'), false);
    if (shutdown) await assert.rejects(finish(), /終了/);
  }
});

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
async function until(check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail('queue did not reach expected state');
}
const record = (id) => ({ localId: id, status: 'submitting', prompt: id, params: { seed: 1 } });

test('job cursors send snapshots once and keep progress, browser saves and pruning independent of history writes', async () => {
  const next = deferred();
  const saved = deferred();
  const q = createQueue({
    prepare: async () => ({ serverGeneration: 1 }),
    submit: async () => ({ id: 'x', status: 'in_progress', progress: 10 }),
    pause: async () => {},
    video: async () => next.promise,
    finish: async (job, options, publish) => {
      job.browserSavePending = true;
      publish();
      await saved.promise;
      job.browserSavePending = false;
      job.savedPath = 'output.mp4';
    },
  });
  const first = q.changes('');
  assert.equal(first.reset, true);
  q.add({ ...record('a'), draft: { text: 'large' }, refs: [], preset: {} }, {}, {}, {});
  await until(() => q.list()[0].progress === 10);
  const active = q.changes(first.cursor);
  assert.equal(active.records[0].draft.text, 'large');
  assert.deepEqual(q.changes(active.cursor), {
    cursor: active.cursor,
    reset: false,
    records: [],
    patches: [],
    removed: [],
  });
  next.resolve({ id: 'x', status: 'completed', progress: 100 });
  await until(() => q.list()[0].browserSavePending);
  const pending = q.changes(active.cursor);
  assert.equal(pending.patches[0].browserSavePending, true);
  for (const key of ['params', 'draft', 'preset', 'refs', 'prompt'])
    assert.ok(!(key in pending.patches[0]));
  saved.resolve();
  await until(() => !q.active());
  const done = q.changes(pending.cursor);
  assert.equal(done.patches[0].savedPath, 'output.mp4');
  assert.equal(done.patches[0].finishing, false);
  assert.equal(q.changes(active.cursor).patches.length, 1);
  assert.equal(q.changes('previous-process:1').reset, true);
  for (let i = 0; i < 257; i++) q.saved('a', String(i));
  assert.equal(q.changes(done.cursor).records[0].savedPath, '256');
  const recent = q.changes('');
  q.retain(new Set(['a']), new Set(['a']));
  const excluded = q.changes(recent.cursor);
  assert.equal(excluded.patches[0].historyExcluded, true);
  q.retain(new Set(), new Set());
  assert.deepEqual(q.changes(excluded.cursor).removed, ['a']);
});

test('queue admission limits count and UTF-8 bytes, returns capacity on all exits', async () => {
  const gate = deferred();
  const bytes = Buffer.byteLength(JSON.stringify({ prompt: '猫' }));
  const q = createQueue({
    maxJobs: 2,
    maxBytes: 2 * bytes,
    prepare: async () => gate.promise,
    submit: async (p) => ({ id: p.prompt, status: p.prompt === '犬' ? 'failed' : 'completed' }),
    finish: async () => {},
  });
  const add = (id, prompt = '猫') => q.add(record(id), {}, { prompt }, {});
  add('a');
  assert.throws(() => add('large', '猫猫'), /合計容量/);
  add('b');
  assert.throws(() => add('c'), /件数/);
  assert.equal(q.list().length, 2);
  q.cancel('b');
  add('c', '犬');
  gate.resolve();
  await until(() => !q.active());
  add('d');
  add('e');
  await until(() => !q.active());
  assert.deepEqual(
    q.list().map((j) => j.status),
    ['completed', 'failed', 'failed', 'completed', 'completed'],
  );
});

test('unchanged polls do not request history writes, completion and saved path do', async () => {
  let polls = 0,
    writes = 0;
  const q = createQueue({
    onChange: () => writes++,
    prepare: async () => {},
    submit: async () => ({ id: 'x', status: 'in_progress', progress: 1 }),
    pause: async () => {},
    video: async () => {
      polls++;
      return {
        id: 'x',
        status: polls < 8 ? 'in_progress' : 'completed',
        progress: 1,
        elapsed_s: polls,
      };
    },
    finish: async (j) => {
      j.savedPath = 'saved.mp4';
    },
  });
  q.add(record('x'), {}, {}, {});
  await until(() => !q.active());
  assert.equal(polls, 8);
  assert.equal(writes, 5);
  assert.equal(q.list()[0].savedPath, 'saved.mp4');
});

test('FIFO owns immutable preset/payload snapshots and waits for saving before switching', async () => {
  const saveGate = deferred();
  const calls = [];
  const queue = createQueue({
    prepare: async (p) => {
      calls.push(['prepare', p.loras[0].strength]);
    },
    submit: async (p) => {
      calls.push(['submit', p.prompt, p.seed]);
      return { id: p.prompt, status: 'completed' };
    },
    video: async () => {
      throw new Error('unexpected poll');
    },
    cancel: async () => {},
    finish: async (job) => {
      if (job.localId === 'a') await saveGate.promise;
      calls.push(['saved', job.localId]);
    },
  });
  const preset = { loras: [{ strength: 1 }] };
  const payload = { prompt: 'a', seed: 10 };
  queue.add(record('a'), preset, payload, { autoSave: true });
  queue.add(record('b'), { loras: [{ strength: 2 }] }, { prompt: 'b', seed: 20 }, {});
  preset.loras[0].strength = 99;
  payload.seed = 99;
  await until(() => queue.list()[0].finishing);
  assert.deepEqual(calls, [
    ['prepare', 1],
    ['submit', 'a', 10],
  ]);
  queue.list()[1].params.seed = 99;
  assert.equal(queue.list()[1].params.seed, 1);
  saveGate.resolve();
  await until(() => !queue.active());
  assert.deepEqual(calls, [
    ['prepare', 1],
    ['submit', 'a', 10],
    ['saved', 'a'],
    ['prepare', 2],
    ['submit', 'b', 20],
    ['saved', 'b'],
  ]);
  await queue.close();
});

test('failed native cancellation waits for recovery before continuing the queue', async () => {
  const gate = deferred();
  const calls = [];
  let polls = 0;
  const queue = createQueue({
    prepare: async () => {},
    submit: async (p) => ({ id: p.prompt, status: p.prompt === 'a' ? 'in_progress' : 'completed' }),
    video: async (id) => {
      polls++;
      return { id, status: 'in_progress' };
    },
    pause: () => new Promise((r) => setTimeout(r, 5)),
    cancel: async (id) => {
      calls.push(['cancel', id]);
      throw new Error('DELETE failed');
    },
    recover: async () => {
      calls.push(['recover']);
      await gate.promise;
    },
    finish: async (job) => {
      calls.push(['finished', job.localId]);
    },
  });
  for (const id of ['a', 'b', 'c']) queue.add(record(id), {}, { prompt: id }, {});
  await until(() => polls > 0);
  queue.cancel('b');
  queue.cancel('a');
  await until(() => calls.some(([name]) => name === 'recover'));
  assert.equal(queue.list()[2].status, 'queued');
  gate.resolve();
  await until(() => !queue.active());
  assert.deepEqual(
    queue.list().map((j) => j.status),
    ['failed', 'failed', 'completed'],
  );
  assert.deepEqual(calls, [['cancel', 'a'], ['recover'], ['finished', 'c']]);
  await queue.close();
});

test('accepted DELETE keeps the engine and waits for acknowledgement before the next job', async () => {
  const gate = deferred();
  const calls = [];
  const queue = createQueue({
    prepare: async () => {},
    submit: async ({ prompt }) => {
      calls.push('submit ' + prompt);
      return { id: prompt, status: prompt === 'a' ? 'queued' : 'completed' };
    },
    pause: () => new Promise((resolve) => setTimeout(resolve, 5)),
    video: async (id) => ({ id, status: 'queued' }),
    cancel: async (id) => {
      calls.push('delete ' + id);
      await gate.promise;
    },
    recover: async () => calls.push('stop'),
    finish: async (job) => calls.push('save ' + job.localId),
  });
  for (const id of ['a', 'b', 'c']) queue.add(record(id), {}, { prompt: id }, {});
  await until(() => queue.list()[0].telaJobId === 'a');
  queue.cancel('b');
  queue.cancel('a');
  await until(() => calls.includes('delete a'));
  assert.equal(queue.list()[2].status, 'queued');
  gate.resolve();
  await until(() => !queue.active());
  assert.deepEqual(calls, ['submit a', 'delete a', 'submit c', 'save c']);
  assert.deepEqual(
    queue.list().map((j) => j.status),
    ['failed', 'failed', 'completed'],
  );
  await queue.close();
});

test('startup failures and save failures are visible without losing following jobs; duplicate IDs do not resubmit', async () => {
  let submitted = 0;
  const queue = createQueue({
    prepare: async (p) => {
      if (p.bad) throw new Error('startup failed');
    },
    submit: async () => {
      submitted++;
      return { id: 'native', status: 'completed' };
    },
    video: async () => {},
    cancel: async () => {},
    finish: async () => {
      throw new Error('disk full');
    },
  });
  queue.add(record('a'), { bad: true }, {}, {});
  queue.add(record('b'), {}, {}, {});
  queue.add(record('b'), {}, {}, {});
  await until(() => !queue.active());
  assert.equal(queue.list()[0].error, 'startup failed');
  assert.equal(queue.list()[1].status, 'completed');
  assert.equal(queue.list()[1].saveError, 'disk full');
  assert.equal(submitted, 1);
  await queue.close();
});

test('progress retries are consecutive, bounded, and never resubmit or restart a healthy job', async () => {
  for (const scenario of ['transient', 'persistent', 'dead', 'cancel', 'missing']) {
    let polls = 0,
      submissions = 0,
      recoveries = 0,
      cancellations = 0;
    const q = createQueue({
      prepare: async () => ({}),
      submit: async () => {
        submissions++;
        return { id: 'x', status: 'in_progress' };
      },
      running: () => scenario !== 'dead',
      pause: async () => {},
      video: async (id) => {
        assert.equal(id, 'x');
        polls++;
        if (scenario === 'transient' && [1, 2, 5, 8].includes(polls))
          return { id, status: polls === 8 ? 'completed' : 'in_progress' };
        if (scenario === 'cancel') q.cancel('a');
        throw Object.assign(new Error('lost'), { status: scenario === 'missing' ? 404 : 503 });
      },
      finish: async () => {},
      cancel: async () => {
        cancellations++;
      },
      recover: async () => {
        recoveries++;
      },
    });
    q.add(record('a'), {}, {}, {});
    await until(() => !q.active());
    assert.equal(submissions, 1);
    assert.equal(polls, scenario === 'transient' ? 8 : scenario === 'persistent' ? 3 : 1);
    assert.equal(recoveries, ['transient', 'cancel'].includes(scenario) ? 0 : 1);
    assert.equal(cancellations, scenario === 'cancel' ? 1 : 0);
    assert.equal(q.list()[0].status, scenario === 'transient' ? 'completed' : 'failed');
  }
});

test('a dropped third HTTP progress request preserves the native job', async (t) => {
  const paths = [],
    delays = [];
  const server = http.createServer((req, res) => {
    paths.push(req.url);
    if (paths.length === 3) return res.destroy();
    res.end(
      JSON.stringify({ id: 'same', status: paths.length >= 4 ? 'completed' : 'in_progress' }),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const client = createNativeClient(() => ({ port: server.address().port, key: 'test' }));
  const q = createQueue({
    prepare: async () => ({}),
    running: () => true,
    submit: async () => ({ id: 'same', status: 'in_progress' }),
    video: (id) => client.nativeRequest('/v1/videos/' + id),
    pause: async (ms) => delays.push(ms),
    finish: async () => {},
  });
  q.add(record('a'), {}, {}, {});
  await until(() => !q.active());
  assert.equal(q.list()[0].status, 'completed');
  assert.deepEqual(paths, Array(4).fill('/v1/videos/same'));
  assert.deepEqual(delays, [500, 500, 500, 1000]);
});
