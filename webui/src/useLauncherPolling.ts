import { startPolling } from './polling.mjs';
import {
  useCallback,
  useRef,
  useEffect,
  useState,
  type RefObject,
  type SetStateAction,
} from 'react';
import type { LauncherStatus, Health } from './types';

import { api } from './api';
import { useJobs } from './store';
import { tr } from './i18n.mjs';
import { isPendingJob } from '../../shared/job-state.mjs';
import type { JobRecord } from './types';

export function useEngineStatus() {
  const [status, commitStatus] = useState<LauncherStatus>();
  const [health, setHealth] = useState<Health>();
  const revision = useRef(0);
  const invalidate = useCallback(() => ++revision.current, []);
  const setStatus = useCallback(
    (value: SetStateAction<LauncherStatus | undefined>) => {
      invalidate();
      commitStatus(value);
    },
    [invalidate],
  );
  // Manual LLM refreshes share the polling request slot. Only the latest request can publish.
  const pending = useRef<Promise<void> | null>(null);
  const refreshStatus = useCallback(
    async (signal?: AbortSignal) => {
      if (signal && pending.current) return pending.current;
      const ticket = invalidate();
      await pending.current;
      if (signal?.aborted || ticket !== revision.current) return;
      const request = Promise.allSettled([api.status(), api.health()]).then(([current, engine]) => {
        if (signal?.aborted || ticket !== revision.current) return;
        if (current.status === 'fulfilled') commitStatus(current.value);
        setHealth(engine.status === 'fulfilled' ? engine.value : undefined);
      });
      pending.current = request;
      try {
        await request;
      } finally {
        if (pending.current === request) pending.current = null;
      }
    },
    [invalidate],
  );
  useEffect(() => {
    const stop = startPolling(refreshStatus, 4000);
    return () => {
      invalidate();
      stop();
    };
  }, [refreshStatus, invalidate]);
  return { status, health, setStatus, refreshStatus };
}

export function useLauncherLogs(showLogs: boolean) {
  const [logs, setLogs] = useState<string[]>([]);
  useEffect(() => {
    if (!showLogs) return;
    return startPolling(async (signal: AbortSignal) => {
      try {
        const { lines } = await api.logs();
        if (!signal.aborted) setLogs(lines);
      } catch {
        // Keep the last readable log during temporary disconnects.
      }
    }, 4000);
  }, [showLogs]);

  return logs;
}

export function useJobPolling(
  loaded: boolean,
  save: (job: JobRecord, interactive: boolean) => Promise<void>,
  submitting: RefObject<JobRecord | undefined>,
  restoredCompleted: RefObject<Set<string>>,
  browserSaving: RefObject<Set<string>>,
) {
  useEffect(() => {
    if (!loaded) return;

    let cursor = '';
    let generation: number | null = null;
    return startPolling(async (signal: AbortSignal) => {
      try {
        const delta = await api.jobs(cursor);
        if (signal.aborted || (cursor === delta.cursor && generation === delta.generation)) return;
        const store = useJobs.getState();
        const updated = new Map([...delta.records, ...delta.patches].map((j) => [j.localId, j]));
        const removed = new Set(delta.removed);
        const existing = new Set(store.items.map((j) => j.localId));
        const additions = delta.records.filter((j) => !existing.has(j.localId)).reverse();
        const next = [...additions, ...store.items]
          .filter((j) => !removed.has(j.localId))
          .map((job) => {
            const patch = updated.get(job.localId);
            if (!patch && (!job.managed || job === submitting.current)) return job;
            if (!patch && delta.reset) {
              if (isPendingJob(job))
                return {
                  ...job,
                  status: 'failed' as const,
                  error: tr('interrupted'),
                  finishing: false,
                  browserSavePending: false,
                  temporaryAvailable: false,
                };
              return job.temporaryAvailable ? { ...job, temporaryAvailable: false } : job;
            }
            // Generation numbers can repeat after a launcher restart. Only a
            // job confirmed by this launcher can gain a temporary link.
            if (!patch)
              return job.temporaryAvailable && generation !== delta.generation
                ? { ...job, temporaryAvailable: false }
                : job;
            const record = { ...job, ...patch };
            const temporaryAvailable =
              delta.generation !== null &&
              record.serverGeneration === delta.generation &&
              !restoredCompleted.current.has(job.localId);
            return { ...record, temporaryAvailable };
          });
        store.load(next);
        cursor = delta.cursor;
        generation = delta.generation;
        for (const record of next) {
          if (record.browserSavePending && !browserSaving.current.has(record.localId)) {
            browserSaving.current.add(record.localId);
            void save(record, false);
          }
        }
      } catch {
        /* Retry after a temporary launcher disconnect. */
      }
    }, 1000);
  }, [loaded, save, submitting, restoredCompleted, browserSaving]);
}
