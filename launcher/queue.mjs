import { isActiveJob } from '../shared/job-state.mjs';
import { InputError } from '../shared/input-error.mjs';
import { isDeepStrictEqual } from 'node:util';
import { jobUpdates } from './job-updates.mjs';

const pollDelays = [500, 1000, 2000];

// One native job at a time: a queued request owns its preset and payload.
export function createQueue({
  prepare,
  submit,
  video,
  running = () => true,
  log = () => {},
  cancel,
  finish,
  recover = async () => {},
  onChange = () => {},
  maxJobs = 16,
  maxBytes = 512 * 1024 * 1024,
  pause = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  const entries = new Map();
  const { touch, changes } = jobUpdates(entries);
  let heldBytes = 0;
  let heldJobs = 0;
  function release(entry) {
    if (entry.payload === null) return;
    heldBytes -= entry.bytes;
    heldJobs--;
    entry.payload = null;
    if (entry.preview) entry.preview = null;
    touch(entry);
  }
  let pumping = false;
  let closed = false;
  const snapshot = (entry) => structuredClone(entry.record);
  // Only the read-only status request can be repeated. Each success resets the budget.
  async function nextProgress(entry, previous) {
    for (const [attempt, delay] of pollDelays.entries()) {
      await pause(delay);
      if (entry.cancelled || closed) return previous;
      try {
        return await video(previous.id);
      } catch (error) {
        if (entry.cancelled || closed) return previous;
        const permanent =
          error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
        if (permanent || !running() || attempt + 1 === pollDelays.length) throw error;
        log(
          `Progress poll failed (${attempt + 1}/${pollDelays.length}), retrying: ${error.name} ${error.status ?? ''}`,
        );
      }
    }
  }
  async function pump() {
    if (pumping || closed) return;
    pumping = true;
    try {
      for (const entry of entries.values()) {
        if (closed || entry.record.status !== 'queued') continue;
        try {
          entry.record.status = 'submitting';
          touch(entry);
          onChange();
          const prepared = await prepare(entry.preset, entry.options?.upscaleSpec);
          if (entry.cancelled || closed) throw new InputError('キャンセルしました');
          Object.assign(entry.record, prepared);
          touch(entry);
          entry.submissionStarted = true;
          const image = entry.preset.type === 'image';
          // Legacy 0.5.24 and earlier servers cannot parse the preview field.
          const legacy = /^v?0\.5\.(\d+)\b/.exec(prepared?.version);
          if (legacy && Number(legacy[1]) < 25) delete entry.payload.preview;
          if (image) {
            entry.controller = new AbortController();
            Object.assign(entry.record, { status: 'in_progress', elapsedUpdatedAt: Date.now() });
            onChange();
          }
          let result = await submit(
            entry.payload,
            entry.controller?.signal,
            image ? 'image' : 'video',
          );
          entry.record.telaJobId = result.id;
          while (true) {
            if (entry.cancelled || closed) {
              // The native worker serializes subsequent renders while cancellation finishes.
              if (!image) await cancel(result.id);
              entry.cancelled = true;
              break;
            }
            const changed = entry.lastStatus !== result.status;
            // Preview metadata travels only in polling deltas, never in saved records.
            const { preview, preview_available, preview_seq, ...persisted } = result;
            let live;
            if (!image && entry.payload.preview === 'vae:fps=6') {
              live = null;
              if (result.status === 'in_progress') {
                if (preview?.available === true) live = preview;
                else if (preview_available === true)
                  live = { available: true, revision: preview_seq, single: true };
              }
            }
            if (
              !isDeepStrictEqual(entry.preview, live) ||
              !isDeepStrictEqual(entry.record.result, persisted)
            ) {
              entry.preview = live;
              touch(entry);
              Object.assign(entry.record, {
                status: result.status,
                progress: result.progress,
                elapsedS: result.elapsed_s,
                elapsedUpdatedAt: Date.now(),
                result: persisted,
                error: result.error?.message,
              });
            }
            // Polling clients receive live progress. Persist transitions
            // and occasional progress changes, never repeated identical polls.
            if (result.status === 'completed') entry.record.finishing = true;
            if (
              changed ||
              (entry.lastProgress !== result.progress && Date.now() - entry.lastWrite >= 5000)
            ) {
              entry.lastWrite = Date.now();
              entry.lastProgress = result.progress;
              entry.lastStatus = result.status;
              onChange();
            }
            if (['completed', 'failed'].includes(result.status)) break;
            result = await nextProgress(entry, result);
          }
          entry.record.completedAt = Date.now();
          if (entry.cancelled)
            Object.assign(entry.record, { status: 'failed', error: 'キャンセルしました' });
          if (entry.record.status === 'completed') {
            entry.record.finishing = true;
            try {
              await finish(entry.record, entry.options, () => touch(entry));
            } catch (error) {
              entry.record.saveError = error.message;
            }
            entry.record.finishing = false;
          }
        } catch (error) {
          if (entry.submissionStarted) {
            try {
              await recover();
            } catch (recoveryError) {
              // An unconfirmed worker must never overlap the next job.
              closed = true;
              for (const pending of entries.values()) {
                if (pending.record.status === 'queued') {
                  Object.assign(pending.record, {
                    status: 'failed',
                    error: recoveryError.message,
                    completedAt: Date.now(),
                  });
                  release(pending);
                }
              }
            }
          }
          Object.assign(entry.record, {
            status: 'failed',
            error: entry.cancelled ? 'キャンセルしました' : error.message,
            completedAt: Date.now(),
            finishing: false,
          });
        } finally {
          // Release the large media body; only history metadata remains in memory.
          release(entry);
          onChange();
        }
      }
    } finally {
      pumping = false;
    }
  }
  return {
    changes,
    list: ({ includeKeys = false } = {}) =>
      [...entries.values()].map((entry) => {
        const job = snapshot(entry);
        if (includeKeys && entry.referenceKeys) {
          let index = 0;
          for (const ref of job.refs) {
            if (!ref.enabled) continue;
            const key = entry.referenceKeys[index++];
            if (key) ref.storageKey = key;
          }
        }
        return job;
      }),
    retain(ids, excluded) {
      for (const [id, entry] of entries) {
        if (entry.payload !== null) continue;
        if (!ids.has(id)) {
          entries.delete(id);
          touch(entry);
        } else if (excluded.has(id) && !entry.record.historyExcluded) {
          entry.record.historyExcluded = true;
          touch(entry);
        }
      }
    },
    active: () => pumping || [...entries.values()].some((e) => isActiveJob(e.record)),
    add(record, preset, payload, options) {
      if (closed) throw new InputError('WebUIを終了中です');
      if (entries.has(record.localId)) return snapshot(entries.get(record.localId));
      if (heldJobs >= maxJobs)
        throw new InputError('キューの件数上限（実行中を含む' + maxJobs + '件）に達しました');
      const bytes = options?.nativeBytes ?? Buffer.byteLength(JSON.stringify(payload));
      if (heldBytes + bytes > maxBytes)
        throw new InputError(
          'キューの合計容量上限（' +
            Math.ceil(maxBytes / 1048576) +
            ' MiB）を超えます。参照素材を減らすか、ジョブの完了をお待ちください',
        );
      const entry = structuredClone({
        bytes,
        record: { ...record, status: 'queued' },
        preset,
        payload,
        options,
      });
      entries.set(record.localId, entry);
      if (Array.isArray(payload.refs)) entry.referenceKeys = payload.refs.map((r) => r?.storageKey);
      touch(entry);
      heldBytes += bytes;
      heldJobs++;
      onChange();
      const result = snapshot(entry);
      void pump();
      return result;
    },
    cancel(id) {
      const entry = entries.get(id);
      if (!entry) throw new InputError('ジョブが見つかりません');
      if (!isActiveJob(entry.record)) return;
      entry.cancelled = true;
      entry.controller?.abort();
      if (entry.record.status === 'queued' && !entry.submissionStarted) {
        Object.assign(entry.record, {
          status: 'failed',
          error: 'キャンセルしました',
          completedAt: Date.now(),
        });
        release(entry);
      }
      onChange();
    },
    saved(id, savedPath) {
      const entry = entries.get(id);
      if (entry) {
        entry.record.savedPath = savedPath;
        touch(entry);
        onChange();
      }
    },
    async close() {
      closed = true;
      for (const entry of entries.values()) {
        entry.controller?.abort();
        if (entry.record.status === 'queued' && !entry.submissionStarted) {
          Object.assign(entry.record, {
            status: 'failed',
            error: 'WebUIを終了しました',
            completedAt: Date.now(),
          });
          release(entry);
        }
      }
      onChange();
      while (pumping) await pause(50);
    },
  };
}
