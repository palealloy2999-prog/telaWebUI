import { isActiveJob, isPendingJob } from '../../shared/job-state.mjs';
import { errorMessage } from './ui-utils';
import { useState, useEffect, useCallback, useRef } from 'react';
import { api } from './api';
import { restoreHistoryRecord } from './user-state.mjs';
import { tr } from './i18n.mjs';
import { useJobs } from './store';
import { useJobPolling } from './useLauncherPolling';
import { chooseDirectory, saveJob } from './storage';
import { retainJobs, historyKind } from '../../shared/history.mjs';
import type { Config, JobRecord, HistoryLimits } from './types';
import type { Workspace } from './useGenerationWorkspace';

type SaveTarget = Pick<Workspace, 'directory' | 'setDirectory'>;
type SaveContext = {
  videoState: SaveTarget;
  imageState: SaveTarget;
  embedMetadata: boolean;
  config?: Config;
};

// Keep one queue observer and one browser-save owner across tab changes.
export function useJobLifecycle(
  currentSave: SaveContext,
  limits: HistoryLimits | undefined,
  notify: (s: string) => void,
) {
  const [saving, setSaving] = useState<string>();
  const jobs = useJobs((s) => s.items),
    loaded = useJobs((s) => s.loaded);
  const [clock, setClock] = useState(Date.now());
  const historyRestored = useRef<JobRecord[] | undefined>(undefined);
  const restoredCompleted = useRef(new Set<string>());
  const submitting = useRef<JobRecord | undefined>(undefined);
  const hasRunningJob = jobs.some((job) => job.status === 'in_progress');
  useEffect(() => {
    if (!hasRunningJob) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasRunningJob]);
  const loadHistory = useCallback((records: JobRecord[]) => {
    const history: JobRecord[] = records.map(restoreHistoryRecord);
    restoredCompleted.current = new Set(
      history.filter((j) => !isActiveJob(j)).map((j) => j.localId),
    );
    useJobs.getState().load(history);
    historyRestored.current = history.filter((j) => !j.managed);
  }, []);
  useEffect(() => {
    if (!limits || !loaded || historyRestored.current === undefined) return;
    const legacy = jobs.filter((job) => !job.managed);
    const previous = historyRestored.current;
    if (previous.length === legacy.length && previous.every((j, i) => j === legacy[i])) return;
    historyRestored.current = legacy;
    api.saveHistory(legacy).catch((e) => notify(tr('historySave', errorMessage(e))));
  }, [jobs, loaded, limits, notify]);
  const browserSaving = useRef(new Set<string>());
  useEffect(() => {
    if (!limits || !loaded) return;
    const current = useJobs.getState().items;
    const retained: JobRecord[] = retainJobs(current, limits, true);
    const kept = retained.map((j) =>
      !j.historyExcluded && !isPendingJob(j) && limits[historyKind(j)!] === 0
        ? { ...j, historyExcluded: true }
        : j,
    );
    if (kept.length !== current.length || kept.some((j, i) => current[i] !== j))
      useJobs.getState().load(kept);
    const ids = new Set(kept.map((j) => j.localId));
    for (const set of [browserSaving.current, restoredCompleted.current])
      for (const id of set) if (!ids.has(id)) set.delete(id);
  }, [jobs, limits, loaded]);
  const saveContext = useRef(currentSave);
  saveContext.current = currentSave;
  const save = useCallback(
    async (job: JobRecord, interactive = true) => {
      if (!job.telaJobId) return;
      setSaving(job.localId);
      try {
        let savedPath: string;
        const isImage = historyKind(job) === 'image',
          ctx = saveContext.current;
        const workspace = isImage ? ctx.imageState : ctx.videoState;
        const path = isImage ? ctx.config?.imageSaveDirectory : ctx.config?.saveDirectory;
        const embed = job.browserSavePending
          ? job.embedMetadata === true
          : saveContext.current.embedMetadata;
        if (path && !job.browserSavePending) {
          savedPath = (await api.saveOutput(job, saveContext.current.embedMetadata)).savedPath;
        } else {
          let dir = workspace.directory;
          if (!dir && interactive) {
            dir = await chooseDirectory(isImage);
            workspace.setDirectory(dir);
          }
          if (!dir) throw new Error(tr('dirRequired'));
          savedPath = await saveJob(
            job,
            api.content(job.telaJobId, isImage),
            dir,
            interactive,
            embed,
          );
        }
        useJobs.getState().update(job.localId, { savedPath });
        if (job.browserSavePending || (job.managed && !path))
          await api.browserSaved(job.localId, savedPath);
        notify(tr('saved'));
      } catch (e) {
        if (job.browserSavePending) await api.browserSaved(job.localId, undefined, errorMessage(e));
        notify(tr('saveFailed') + ' ' + errorMessage(e));
      } finally {
        setSaving(undefined);
      }
    },
    [notify],
  );
  useJobPolling(loaded && !!limits, save, submitting, restoredCompleted, browserSaving);
  return { jobs, loaded, clock, saving, save, submitting, loadHistory };
}
