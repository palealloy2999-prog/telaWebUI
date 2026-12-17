import {
  isActiveJob,
  isPendingJob,
  isCancellableJob,
  isHistoryJob,
  isSavingJob,
} from '../shared/job-state.mjs';
import { loadReferences } from '../webui/src/persistence.mjs';
import { startPolling } from '../webui/src/polling.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { saveGeneration } from '../launcher/user-data.mjs';
import { validateLegacyHistory } from '../launcher/history.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { historyKind, retainJobs } from '../shared/history.mjs';
import { matchRefs, refWarnings, buildRequest, promptContext } from '../webui/src/request.mjs';
import { initializeUserState, restoreHistoryRecord } from '../webui/src/user-state.mjs';
import { prepareRestore } from '../webui/src/restore.mjs';
import { validateJob } from '../launcher/jobs.mjs';
import { metadataJob } from './fixtures/mp4.mjs';
import { resolutionFor } from '../webui/src/generation.mjs';

test('kind conflicts never occupy either history limit; old records can lack a preset', () => {
  const image = { params: { mode: 'Image', frames: 1 }, status: 'completed' };
  const conflict = { ...image, preset: { type: 'video' } };
  assert.equal(historyKind(image), 'image');
  assert.equal(historyKind(conflict), null);
  assert.deepEqual(retainJobs([conflict, image], { video: 1, image: 1 }), [image]);
  assert.throws(() => buildRequest('x', { ...metadataJob.params, mode: 'I2AV' }, []));
});

test('identical 2/3 Mpx sizes cannot override preset, mode or payload kind', () => {
  for (const megapixels of [2, 3])
    for (const type of ['image', 'video'])
      for (const mode of ['Image', 'T2VA', 'unknown'])
        for (const png of [true, false]) {
          const size = resolutionFor('1:1', megapixels);
          const params = {
            mode,
            frames: mode === 'Image' ? 1 : 22,
            audio: 'none',
            seed: 42,
            advanced: {},
            size,
            aspectRatio: '1:1',
            megapixels,
          };
          const data = {
            preset: { ...metadataJob.preset, type },
            record: { localId: 'test', params, refs: [] },
            payload: {
              prompt: 'test',
              size,
              seed: 42,
              refs: [],
              ...(png
                ? { output_format: 'png', response_format: 'url' }
                : { frames: 22, audio: 'none' }),
            },
          };
          const check = () => validateJob(structuredClone(data));
          if ((type === 'image') === png && mode === (png ? 'Image' : 'T2VA')) {
            assert.doesNotThrow(check);
            data.record.refs = [{ kind: 'video', enabled: true }];
            assert.throws(check);
            if (png) {
              data.payload.refs = ['data:image/png;base64,AA=='];
              assert.throws(check);
            }
          } else assert.throws(check);
        }
});

test('restore is planned before any write; reference matches are one to one', () => {
  const ref = {
    kind: 'picture',
    name: 'x',
    id: 'a',
    enabled: true,
    file: { size: 1, lastModified: 2 },
  };
  const meta = { ...ref, bytes: 1, lastModified: 2 };
  const current = [ref, { ...ref, id: 'b' }];
  assert.deepEqual(
    matchRefs([meta, meta, meta], current).map((r) => r?.id),
    ['a', 'b', undefined],
  );
  assert.equal(matchRefs([{ ...meta, kind: 'video' }], current)[0], null);
  const job = { ...metadataJob, params: { ...metadataJob.params, mode: 'Ref2VA' }, refs: [meta] };
  assert.throws(() => prepareRestore(job, [], false, []));
  assert.throws(() => prepareRestore(job, current, true, []));
  assert.equal(prepareRestore(job, current, false, []).items[1].enabled, false);
  assert.equal(current[1].enabled, true);
  const params = { ...job.params, mode: 'T2VA' };
  assert.equal(promptContext(params, current).references, 'none');
  assert.ok(refWarnings('<Picture 1>', current, params).length);
});

test('dedicated image slot wins over misplaced duplicate, correction persisted once', async () => {
  const generation = {
    preset: { type: 'image' },
    params: { mode: 'Image', frames: 1 },
    prompt: 'old',
  };
  const imageGeneration = {
    ...generation,
    params: { ...generation.params, megapixels: 0.6 },
    prompt: 'new',
  };
  const saved = [];
  const result = await initializeUserState(
    {
      userState: async () => ({ generation, imageGeneration, history: [] }),
      saveGeneration: async (s) => saved.push(s),
    },
    async () => undefined,
  );
  assert.equal(result.imageGeneration.prompt, 'new');
  assert.equal(result.saved, undefined);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].params.megapixels, 4);
  assert.equal(generation.prompt, 'old');
});

test('writing a video preserves the misplaced old image and the current image', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-draft-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const old = { preset: { type: 'image' }, prompt: 'old image' };
  await fs.writeFile(path.join(dir, 'generation.json'), JSON.stringify(old));
  await fs.writeFile(path.join(dir, 'image-generation.json'), 'current');
  await saveGeneration(dir, { ...metadataJob, version: 1, refs: [] });
  const backup = (await fs.readdir(dir)).find((n) => n.startsWith('legacy-image-'));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, backup))), old);
  assert.equal(await fs.readFile(path.join(dir, 'image-generation.json'), 'utf8'), 'current');
});

test('legacy history cannot replace a managed id or move records between tabs', () => {
  const row = { ...metadataJob, preset: undefined, localId: 'a', status: 'completed' };
  assert.doesNotThrow(() => validateLegacyHistory([row], []));
  for (const previous of [
    { ...row, managed: true },
    { ...row, params: { mode: 'Image', frames: 1 } },
  ])
    assert.throws(() => validateLegacyHistory([row], [previous]));
  for (const bad of [
    { ...row, params: {} },
    { ...row, managed: true },
    { ...row, preset: metadataJob.preset },
  ])
    assert.throws(() => validateLegacyHistory([bad], []));
});

test('a missing video reference does not discard the image draft or history', async () => {
  const image = {
    params: { mode: 'Image', frames: 1, audio: 'none', advanced: {} },
    preset: { type: 'image' },
  };
  const result = await initializeUserState(
    {
      userState: async () => ({
        generation: metadataJob,
        imageGeneration: image,
        history: [metadataJob],
      }),
      loadGeneration: async () => {
        throw Error('missing file');
      },
    },
    async () => undefined,
  );
  assert.equal(result.saved, undefined);
  assert.deepEqual(result.errors, ['missing file']);
  assert.equal(result.records.length, 1);
  assert.deepEqual(result.imageGeneration, image);
});

test('legacy history cannot resume a native job or trigger browser autosave', () => {
  for (const status of ['queued', 'submitting', 'in_progress']) {
    const old = {
      ...metadataJob,
      managed: false,
      status,
      telaJobId: 'old',
      temporaryAvailable: true,
    };
    const restored = restoreHistoryRecord(old);
    assert.equal(restored.status, 'failed');
    assert.ok(restored.error);
    assert.equal(restored.temporaryAvailable, false);
    assert.equal(restored.params, old.params);
    assert.equal(old.status, status);
    assert.equal(restoreHistoryRecord({ ...old, managed: true }).status, status);
  }
  const completed = {
    ...metadataJob,
    managed: false,
    status: 'completed',
    savedPath: 'keep.mp4',
    browserSavePending: true,
  };
  const restored = restoreHistoryRecord(completed);
  assert.equal(restored.browserSavePending, false);
  assert.equal(restored.status, 'completed');
  assert.equal(restored.savedPath, completed.savedPath);
  assert.equal(restored.prompt, completed.prompt);
  assert.equal(restoreHistoryRecord({ ...completed, managed: true }).browserSavePending, true);
});

test('saving blocks the next generation but does not allow cancellation or consume history slots', () => {
  for (const status of ['queued', 'submitting', 'in_progress']) {
    const job = { status, managed: true };
    assert.ok(isActiveJob(job) && isCancellableJob(job) && isPendingJob(job));
    assert.equal(isCancellableJob({ ...job, managed: false }), false);
  }
  const job = { status: 'completed', managed: true };
  for (const flag of ['finishing', 'browserSavePending']) {
    const saving = { ...job, [flag]: true };
    assert.ok(isSavingJob(saving) && isPendingJob(saving));
    assert.ok(!isActiveJob(saving) && !isCancellableJob(saving) && !isHistoryJob(saving));
  }
  assert.ok(isHistoryJob(job));
  assert.ok(!isHistoryJob({ ...job, historyExcluded: true }));
  assert.ok(!isPendingJob({ status: 'failed' }));
});

test('reference restoration bounds simultaneous reads, preserves order and isolates missing files', async () => {
  const refs = Array.from({ length: 9 }, (_, i) => ({
    name: String(i),
    id: i,
    kind: 'picture',
    enabled: true,
  }));
  let active = 0,
    peak = 0;
  const loaded = await loadReferences(refs, async (ref) => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 9 - ref.id));
    active--;
    if (ref.id === 2 || ref.id === 6) throw Error('missing');
    return new Blob([ref.name]);
  });
  assert.equal(peak, 3);
  assert.deepEqual(
    loaded.refs.map((r) => r.id),
    [0, 1, 3, 4, 5, 7, 8],
  );
  assert.deepEqual(
    loaded.missingRefs.map((r) => r.id),
    [2, 6],
  );
  assert.deepEqual(await Promise.all(loaded.refs.map((r) => r.file.text())), [
    '0',
    '1',
    '3',
    '4',
    '5',
    '7',
    '8',
  ]);
});

test('a slow poll cannot overlap its successor and cleanup invalidates an outstanding result', async () => {
  const pause = () => new Promise((r) => setTimeout(r, 15));
  let calls = 0,
    applied = 0;
  const first = Promise.withResolvers(),
    second = Promise.withResolvers(),
    started = Promise.withResolvers();
  const stop = startPolling(async (signal) => {
    calls++;
    if (calls === 1) await first.promise;
    else {
      started.resolve();
      await second.promise;
    }
    if (!signal.aborted) applied++;
  }, 1);
  try {
    await pause();
    assert.equal(calls, 1);
    first.resolve();
    await started.promise;
    stop();
    second.resolve();
    await pause();
    assert.equal(calls, 2);
    assert.equal(applied, 1);
  } finally {
    stop();
    first.resolve();
    second.resolve();
  }
});
