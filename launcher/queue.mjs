// One native job at a time: a queued request owns its preset and payload.
export function createQueue({
  prepare,
  submit,
  video,
  cancel,
  finish,
  recover = async () => {},
  onChange = () => {},
  pause = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  const entries = new Map();
  let pumping = false;
  let closed = false;
  const snapshot = (entry) => structuredClone(entry.record);
  async function pump() {
    if (pumping || closed) return;
    pumping = true;
    try {
      for (const entry of entries.values()) {
        if (closed || entry.record.status !== 'queued') continue;
        try {
          entry.record.status = 'submitting';
          onChange();
          const prepared = await prepare(entry.preset);
          if (entry.cancelled || closed) throw new Error('キャンセルしました');
          Object.assign(entry.record, prepared);
          entry.submissionStarted = true;
          let result = await submit(entry.payload);
          entry.record.telaJobId = result.id;
          while (true) {
            if ((entry.cancelled || closed) && !entry.cancelSent) {
              await cancel(result.id);
              entry.cancelSent = true;
              // Native DELETE removes the record before its worker has finished.
              // Recovery stops the owned process before advancing to another job.
              throw new Error('キャンセルしました');
            }
            Object.assign(entry.record, {
              status: result.status,
              progress: result.progress,
              elapsedS: result.elapsed_s,
              elapsedUpdatedAt: Date.now(),
              result,
              error: result.error?.message,
            });
            onChange();
            if (['completed', 'failed'].includes(result.status)) break;
            await pause(500);
            result = await video(result.id);
          }
          entry.record.completedAt = Date.now();
          if (entry.cancelled)
            Object.assign(entry.record, { status: 'failed', error: 'キャンセルしました' });
          if (entry.record.status === 'completed') {
            entry.record.finishing = true;
            try {
              await finish(entry.record, entry.options);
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
                  pending.payload = null;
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
          entry.payload = null;
          onChange();
        }
      }
    } finally {
      pumping = false;
    }
  }
  return {
    list: () => [...entries.values()].map(snapshot),
    active: () =>
      pumping ||
      [...entries.values()].some((e) =>
        ['queued', 'submitting', 'in_progress'].includes(e.record.status),
      ),
    add(record, preset, payload, options) {
      if (closed) throw new Error('WebUIを終了中です');
      if (entries.has(record.localId)) return snapshot(entries.get(record.localId));
      const entry = structuredClone({
        record: { ...record, status: 'queued' },
        preset,
        payload,
        options,
      });
      entries.set(record.localId, entry);
      onChange();
      const result = snapshot(entry);
      void pump();
      return result;
    },
    cancel(id) {
      const entry = entries.get(id);
      if (!entry) throw new Error('ジョブが見つかりません');
      if (!['queued', 'submitting', 'in_progress'].includes(entry.record.status)) return;
      entry.cancelled = true;
      if (entry.record.status === 'queued') {
        Object.assign(entry.record, {
          status: 'failed',
          error: 'キャンセルしました',
          completedAt: Date.now(),
        });
        entry.payload = null;
      }
      onChange();
    },
    saved(id, savedPath) {
      const entry = entries.get(id);
      if (entry) {
        entry.record.savedPath = savedPath;
        onChange();
      }
    },
    async close() {
      closed = true;
      for (const entry of entries.values()) {
        if (entry.record.status === 'queued' && !entry.submissionStarted) {
          Object.assign(entry.record, {
            status: 'failed',
            error: 'WebUIを終了しました',
            completedAt: Date.now(),
          });
          entry.payload = null;
        }
      }
      onChange();
      while (pumping) await pause(50);
    },
  };
}
