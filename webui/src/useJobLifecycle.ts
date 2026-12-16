import { active, errorMessage } from './ui-utils';
import { useState, useEffect, useCallback, useRef } from 'react';
import { api } from './api';
import { tr } from './i18n.mjs';
import { useJobs } from './store';
import { useJobPolling } from './useLauncherPolling';
import { chooseDirectory, saveJob } from './storage';
import { retainJobs, historyKind, pendingJob } from '../../shared/history.mjs';
import type { Config, JobRecord, TelaVideo, HistoryLimits } from './types';
import type { Workspace } from './useGenerationWorkspace';

type SaveContext = {
  videoState: Workspace;
  imageState: Workspace;
  autoSave: boolean;
  embedMetadata: boolean;
  config?: Config;
};

// Keep one queue observer and one browser-save owner across tab changes.
export function useJobLifecycle(
  currentSave: SaveContext,
  limits: HistoryLimits,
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
    restoredCompleted.current = new Set(
      (records || []).filter((j) => !active(j)).map((j) => j.localId),
    );
    useJobs.getState().load(
      (records || []).map((j) =>
        j.status === 'submitting' && !j.managed
          ? {
              ...j,
              status: 'failed',
              error: tr('lost'),
            }
          : { ...j, temporaryAvailable: false },
      ),
    );
    historyRestored.current = useJobs.getState().items.filter((j) => !j.managed);
  }, []);
  useEffect(() => {
    if (!loaded || historyRestored.current === undefined) return;
    const legacy = jobs.filter((job) => !job.managed);
    const previous = historyRestored.current;
    if (previous.length === legacy.length && previous.every((j, i) => j === legacy[i])) return;
    historyRestored.current = legacy;
    api.saveHistory(legacy).catch((e) => notify(tr('historySave', errorMessage(e))));
  }, [jobs, loaded, notify]);
  const monitors = useRef(new Map<string, () => void>());
  const browserSaving = useRef(new Set<string>());
  useEffect(() => {
    const current = useJobs.getState().items;
    const retained: JobRecord[] = retainJobs(current, limits, true);
    const kept = retained.map((j) =>
      !j.historyExcluded && !pendingJob(j) && limits[historyKind(j)!] === 0
        ? { ...j, historyExcluded: true }
        : j,
    );
    if (kept.length !== current.length || kept.some((j, i) => current[i] !== j))
      useJobs.getState().load(kept);
    const ids = new Set(kept.map((j) => j.localId));
    for (const set of [browserSaving.current, restoredCompleted.current])
      for (const id of set) if (!ids.has(id)) set.delete(id);
  }, [jobs, limits]);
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
  useJobPolling(loaded, save, submitting, restoredCompleted, browserSaving);
  useEffect(() => {
    for (const job of jobs) {
      if (job.managed || !job.telaJobId || !active(job) || monitors.current.has(job.localId))
        continue;
      const id = job.localId,
        serverId = job.telaJobId;
      const update = (video: TelaVideo) => {
        const old = useJobs.getState().items.find((j) => j.localId === id);
        if (!old || !active(old)) return;
        const patch: Partial<JobRecord> = {
          status: video.status,
          progress: video.progress,
          elapsedS: video.elapsed_s,
          elapsedUpdatedAt: Date.now(),
          result: video,
          error: video.error?.message,
          connectionError: undefined,
        };
        if (video.status === 'completed' || video.status === 'failed')
          patch.completedAt = Date.now();
        useJobs.getState().update(id, patch);
        if (video.status === 'completed' && saveContext.current.autoSave)
          void save({ ...old, ...patch }, false);
      };
      const close = api.events(serverId, update, () => {
        useJobs.getState().update(id, { connectionError: tr('retry') });
      });
      // A polling fallback also detects expired / removed jobs when EventSource retries a 404.
      const timer = setInterval(() => {
        api
          .video(serverId)
          .then(update)
          .catch((e) => {
            if (/not found|見つかりません/i.test(errorMessage(e)))
              useJobs.getState().update(id, {
                status: 'failed',
                error: tr('lostJob'),
              });
          });
      }, 5000);
      monitors.current.set(id, () => {
        close();
        clearInterval(timer);
      });
    }
    for (const [id, close] of monitors.current)
      if (!jobs.some((j) => j.localId === id && active(j))) {
        close();
        monitors.current.delete(id);
      }
  }, [jobs, save]);
  useEffect(() => {
    const map = monitors.current;
    return () => {
      for (const close of map.values()) close();
      map.clear();
    };
  }, []);
  return { jobs, loaded, clock, saving, save, submitting, loadHistory };
}
