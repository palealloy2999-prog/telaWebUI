import { useEffect, useState, type RefObject } from 'react';
import { api } from './api';
import { useJobs } from './store';
import { tr } from './i18n.mjs';
import { pendingJob } from '../../shared/history.mjs';
import type { JobRecord } from './types';

export function useLauncherLogs(showLogs: boolean) {
  const [logs, setLogs] = useState<string[]>([]);
  useEffect(() => {
    if (!showLogs) return;
    let live = true;
    let timer: number;
    const poll = async () => {
      try {
        const { lines } = await api.logs();
        if (live) setLogs(lines);
      } catch {
        // Keep the last readable log during temporary disconnects.
      } finally {
        if (live) timer = window.setTimeout(poll, 4000);
      }
    };
    void poll();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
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
    let live = true;
    let polling = false;
    let cursor = '';
    let generation: number | null = null;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const delta = await api.jobs(cursor);
        if (!live || (cursor === delta.cursor && generation === delta.generation)) return;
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
              if (pendingJob(job))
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
      } finally {
        polling = false;
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 1000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [loaded, save, submitting, restoredCompleted, browserSaving]);
}
