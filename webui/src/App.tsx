import { JobCard } from './JobCard';
import { GenerationSettings } from './GenerationSettings';
import { PromptPanel } from './PromptPanel';
import { HistoryPanel } from './HistoryPanel';
import { prepareRestore } from './restore.mjs';
import { prepareSubmission, makeRecord } from './submission';
import {
  defaultHistoryLimits,
  retainJobs,
  pendingJob,
  historyKind,
} from '../../shared/history.mjs';
import { version as webuiVersion } from '../package.json';
import { Help } from './Help';
import { tr, setLocale, locale, subscribeLocale, registerCatalogs } from './i18n.mjs';
import { useSyncExternalStore, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, request, toDataUri } from './api';
import { upscaleEndpoint, upscaleProblem } from './Upscale';
import type { UpscaleCatalog } from './types';
import { References } from './References';
import { ResourceMeters } from './ResourceMeters';
import { Settings } from './Settings';
import { useGenerationWorkspace, originalDraft } from './useGenerationWorkspace';
import { captureGeneration } from './persistence.mjs';
import { isActivePreset, presetInputs } from './presets.mjs';
import { initializeUserState } from './user-state.mjs';
import { formDefaults } from './generation.mjs';
import { promptContext, switchTemplate } from './request.mjs';
import { initialParams, initialImageParams, workspaceStores, useJobs } from './store';
import { chooseDirectory, readState, saveJob } from './storage';
import type { SaveDirectory } from './storage';
import type {
  Config,
  GenerateParams,
  SavedGeneration,
  Health,
  JobRecord,
  LauncherStatus,
  Preset,
  RefItem,
  ImportedMetadata,
  TelaVideo,
} from './types';

const active = (j: JobRecord) => ['submitting', 'queued', 'in_progress'].includes(j.status);
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));
export default function App() {
  useSyncExternalStore(subscribeLocale, locale);
  const [image, setImage] = useState(false);
  const videoState = useGenerationWorkspace(false),
    imageState = useGenerationWorkspace(true);
  const {
    storedDraft,
    setDraft,
    generationPreset,
    missing,
    setMissing,
    directory,
    setDirectory,
    restoredInput,
    initializedPreset,
  } = image ? imageState : videoState;
  const { useForm, useRefs } = image ? imageState : videoState;
  const [tab, setTab] = useState('generate'),
    [dirty, setDirty] = useState(false),
    [notice, setNotice] = useState('');
  const [config, setConfig] = useState<Config>(),
    [allPresets, setPresets] = useState<Preset[]>([]),
    [status, setStatus] = useState<LauncherStatus>();
  const presets = useMemo(
    () => allPresets.filter((p) => (p.type === 'image') === image),
    [allPresets, image],
  );
  const saveDirectory = image ? config?.imageSaveDirectory : config?.saveDirectory;
  const [health, setHealth] = useState<Health>(),
    [logs, setLogs] = useState<string[]>([]),
    [showLogs, setShowLogs] = useState(false);
  const [sending, setSending] = useState(false),
    [switching, setSwitching] = useState(false);
  const [limits, setLimits] = useState(defaultHistoryLimits);
  const [autoSave, setAutoSave] = useState(true),
    [embedMetadata, setEmbedMetadata] = useState(true),
    [saving, setSaving] = useState<string>();
  const [importedPreset, setImportedPreset] = useState<Preset>();
  const [initError, setInitError] = useState('');
  const [inputLoaded, setInputLoaded] = useState(false);
  const [clock, setClock] = useState(Date.now());
  const { params, setParams } = useForm();
  const [upscaleCatalog, setUpscaleCatalog] = useState<UpscaleCatalog>();

  const llmConfigured = !!status?.llm?.configured;
  const draft =
    !llmConfigured && storedDraft.useLlm ? { ...storedDraft, useLlm: false } : storedDraft;
  useEffect(() => {
    if (status?.llm?.configured === false && storedDraft.useLlm)
      setDraft((current) => ({ ...current, useLlm: false }));
  }, [status?.llm?.configured, storedDraft.useLlm]);
  const [executing, setExecuting] = useState(false);
  const [stoppingLlm, setStoppingLlm] = useState(false);
  const llmBusy = executing || stoppingLlm || !!status?.llm?.busy;
  const prompt = draft.useLlm ? draft.output : draft.original;
  function setPrompt(value: string) {
    setDraft(draft.useLlm ? { ...draft, output: value } : { ...draft, original: value });
  }
  const refs = useRefs((s) => s.items),
    jobs = useJobs((s) => s.items),
    loaded = useJobs((s) => s.loaded);
  const promptArea = useRef<HTMLTextAreaElement>(null);
  const configuredDefaults = formDefaults(generationPreset?.defaults);
  const llmContext = useMemo(() => promptContext(params, refs), [params, refs]);
  const historyRestored = useRef<string | undefined>(undefined);
  const restoredCompleted = useRef(new Set<string>());
  const hasRunningJob = jobs.some((job) => job.status === 'in_progress');
  useEffect(() => {
    if (!hasRunningJob) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasRunningJob]);
  const noticeTimer = useRef<number | undefined>(undefined);
  const dismissNotice = useCallback(() => {
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = undefined;
    setNotice('');
  }, []);
  const notify = useCallback(
    (message: string) => {
      window.clearTimeout(noticeTimer.current);
      setNotice(message);
      if (message) noticeTimer.current = window.setTimeout(dismissNotice, 5000);
    },
    [dismissNotice],
  );
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);
  const refresh = useCallback(async () => {
    const [c, p] = await Promise.all([api.config(), api.presets()]);
    setConfig(c);
    setPresets(p);
  }, []);
  useEffect(() => {
    refresh().catch((e) => setInitError(errorMessage(e)));
    request<UpscaleCatalog>(upscaleEndpoint)
      .then(setUpscaleCatalog)
      .catch((e) => notify(errorMessage(e)));
    initializeUserState(api, readState)
      .then(async (value) => {
        registerCatalogs(value.locales);
        setLocale(value.language);
        const records = value.records as JobRecord[],
          dir = value.dir as SaveDirectory | undefined,
          auto = value.auto as boolean,
          saved = value.saved as SavedGeneration | undefined;
        historyRestored.current = JSON.stringify(records.filter((j) => !j.managed));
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
        videoState.setDirectory(dir);
        try {
          imageState.setDirectory(
            (await readState('image-directory')) as SaveDirectory | undefined,
          );
          if (value.imageGeneration) {
            const savedImage = await api.loadGeneration(value.imageGeneration);
            imageState.restoreSaved(savedImage);
          }
        } catch (e) {
          notify(tr('inputRestore', errorMessage(e)));
        }
        setLimits(value.limits ?? defaultHistoryLimits);
        setAutoSave(auto ?? true);
        setEmbedMetadata(value.embed);
        if (saved)
          try {
            videoState.restoreSaved(saved);
          } catch (e) {
            notify(tr('inputRestore', errorMessage(e)));
          }
        if (value.errors.length) notify(tr('inputRestore', value.errors.join(' / ')));
        setInputLoaded(true);
      })
      .catch((e) => {
        notify(tr('historyLoad', errorMessage(e)));
        useJobs.getState().load([]);
        setInputLoaded(true);
      });
  }, [refresh, notify]);
  useEffect(() => {
    if (!loaded || historyRestored.current === undefined) return;
    const legacy = jobs.filter((job) => !job.managed);
    const key = JSON.stringify(legacy);
    if (historyRestored.current === key) return;
    historyRestored.current = key;
    api.saveHistory(legacy).catch((e) => notify(tr('historySave', errorMessage(e))));
  }, [jobs, loaded, notify]);
  useEffect(() => {
    let live = true;
    const poll = async () => {
      const [s, h, l] = await Promise.allSettled([api.status(), api.health(), api.logs()]);
      if (!live) return;
      if (s.status === 'fulfilled') setStatus(s.value);
      setHealth(h.status === 'fulfilled' ? h.value : undefined);
      if (l.status === 'fulfilled') setLogs(l.value.lines);
    };
    void poll();
    const timer = setInterval(() => void poll(), 4000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  function loadPreset(preset: Preset, keepInputs = false) {
    const isImage = preset.type === 'image';
    const workspace = isImage ? imageState : videoState;
    workspace.setGenerationPreset(structuredClone(preset));
    if (keepInputs) return;
    const form = workspace.useForm.getState();
    form.setParams(presetInputs(form.params, preset));
  }
  function onPresetSaved(saved: Preset) {
    setPresets((current) =>
      current.some((p) => p.name === saved.name)
        ? current.map((p) => (p.name === saved.name ? saved : p))
        : [...current, saved],
    );
    const workspace = saved.type === 'image' ? imageState : videoState;
    if (isActivePreset(workspace.generationPreset, saved)) loadPreset(saved);
  }
  useEffect(() => {
    if (!inputLoaded || !presets.length || initializedPreset.current) return;
    initializedPreset.current = true;
    if (generationPreset) return;
    const preset = presets.find((p) => p.name === config?.defaultPreset) || presets[0];
    loadPreset(preset, restoredInput.current);
  }, [inputLoaded, presets, config, generationPreset]);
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
  const currentSave = { videoState, imageState, autoSave, embedMetadata, config };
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
  useEffect(() => {
    if (!loaded) return;
    let live = true;
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const records = await api.jobs();
        if (!live) return;
        for (const record of records) {
          const existing = useJobs.getState().items.find((j) => j.localId === record.localId);
          const temporaryAvailable =
            record.temporaryAvailable && !restoredCompleted.current.has(record.localId);
          if (existing) {
            const next = { ...existing, ...record, temporaryAvailable };
            if (JSON.stringify(existing) !== JSON.stringify(next))
              useJobs.getState().update(record.localId, next);
          } else useJobs.getState().add({ ...record, temporaryAvailable });
          if (record.browserSavePending && !browserSaving.current.has(record.localId)) {
            browserSaving.current.add(record.localId);
            void save(record, false);
          }
        }
        for (const job of useJobs.getState().items) {
          if (
            job.managed &&
            active(job) &&
            !records.some((r) => r.localId === job.localId) &&
            !sending
          )
            useJobs.getState().update(job.localId, {
              status: 'failed',
              error: tr('interrupted'),
            });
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
  }, [loaded, save, sending]);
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
  function patch(patch: Partial<GenerateParams>) {
    const next = { ...params, ...patch };
    if (patch.mode !== undefined || patch.frames !== undefined) {
      setDraft((current) => ({
        ...current,
        original: switchTemplate(current.original, params, next),
      }));
    }
    setParams(next);
  }
  function changeAdvanced(key: string, value: string) {
    const advanced = { ...params.advanced };
    if (value) advanced[key] = value;
    else delete advanced[key];
    patch({ advanced });
  }
  function insert(text: string) {
    const textarea = promptArea.current,
      start = textarea?.selectionStart ?? prompt.length,
      end = textarea?.selectionEnd ?? start;
    setPrompt(prompt.slice(0, start) + text + prompt.slice(end));
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(start + text.length, start + text.length);
    });
  }
  async function restart(preset: Preset) {
    if (sending) {
      notify(tr('waitRefs'));
      return;
    }
    setSwitching(true);
    try {
      setStatus(await api.restart(preset, false, params.upscale));
      setImportedPreset(undefined);
      notify(tr('ready'));
    } finally {
      setSwitching(false);
    }
  }
  function applyRestore(source: ImportedMetadata, metadata = false) {
    const plan = prepareRestore(
      source,
      useRefs.getState().items,
      image,
      jobs,
      metadata ? (image ? initialImageParams() : initialParams()) : undefined,
      metadata
        ? (missing: JobRecord['refs']) =>
            confirm(tr('restoreMissing', missing.map((r) => r.name).join(', ')))
        : undefined,
    );
    if (plan.preset) loadPreset(plan.preset, true);
    setDraft(plan.draft);
    setParams(plan.params);
    setMissing(plan.absent);
    useRefs.getState().set(plan.items);
    restoredInput.current = true;
    if (metadata) notify(tr('metaRestored') + (plan.absent.length ? ' ' + tr('addMissing') : ''));
    return plan.matched as RefItem[];
  }
  function restore(job: JobRecord) {
    try {
      return applyRestore(job);
    } catch (error) {
      notify(errorMessage(error));
      return null;
    }
  }
  function metadataCheckbox() {
    return (
      <label className="check">
        <input
          type="checkbox"
          checked={embedMetadata}
          onChange={(event) => {
            setEmbedMetadata(event.target.checked);
            api
              .savePreferences({ autoSave, embedMetadata: event.target.checked })
              .catch((error) => notify(errorMessage(error)));
          }}
        />
        <Help topic={image ? 'pngMeta' : 'meta'}>{tr('meta')}</Help>
      </label>
    );
  }
  async function submit(job?: JobRecord) {
    if (sending || !inputLoaded || llmBusy) return;
    const inputDraft = job ? (job.draft ?? originalDraft(job.prompt)) : draft;
    let inputRefs = useRefs.getState().items,
      inputParams = structuredClone(useForm.getState().params),
      inputPrompt = prompt;
    if (job) {
      const restored = restore(job);
      if (!restored) return;
      inputRefs = restored;
      inputParams = job.params;
      inputPrompt = job.prompt;
    } else if (missing.length && !confirm(tr('missingConfirm'))) return;
    setSending(true);
    let record: JobRecord | undefined;
    try {
      const preset = job?.preset || generationPreset;
      if (inputParams.upscale) {
        const issue = upscaleProblem(inputParams.upscale, upscaleCatalog);
        if (issue) throw new Error(issue);
      }
      if (!preset) throw new Error(tr('loadPreset'));
      const {
        formParams,
        selected,
        kind,
        params: effective,
        payload: prepared,
      } = prepareSubmission(inputParams, preset, image, inputRefs, inputPrompt, !!job);
      inputParams = effective;
      const enabled = selected.filter((r) => r.enabled);
      const estimated =
        enabled.reduce((sum, r) => sum + Math.ceil(r.file.size / 3) * 4 + 200, 0) +
        inputPrompt.length * 4;
      if (estimated > 256 * 1024 * 1024) throw new Error(tr('largeRefs'));
      if (estimated > 220 * 1024 * 1024 && !confirm(tr('largeConfirm'))) return;
      await api.saveGeneration(
        {
          ...captureGeneration(inputPrompt, formParams, inputRefs),
          draft: inputDraft,
          preset,
        },
        kind,
      );
      const dataRefs = await Promise.all(enabled.map((r) => toDataUri(r.file)));
      const payload = { ...prepared, refs: dataRefs };
      if (new Blob([JSON.stringify(payload)]).size > 256 * 1024 * 1024)
        throw new Error(tr('largeBody'));
      record = makeRecord(
        inputPrompt,
        inputParams,
        inputDraft,
        selected,
        payload,
        preset,
        health?.version,
        status?.generation,
      );
      useJobs.getState().add(record);
      const queued = await api.enqueue(record, preset, payload, autoSave, embedMetadata, kind);
      if (!job) {
        const latest = useForm.getState().params;
        if (latest.seed === params.seed && latest.seedMode === params.seedMode)
          setParams({ ...latest, seed: formParams.seed });
      }
      useJobs.getState().update(record.localId, queued);
      setMissing((current) => (current === missing ? [] : current));
      notify(tr('queued'));
    } catch (e) {
      if (record)
        useJobs.getState().update(record.localId, { status: 'failed', error: errorMessage(e) });
      notify(errorMessage(e));
    } finally {
      setSending(false);
    }
  }
  const launchError = status?.lastError || initError;
  const engineState = status?.busy ? 'loading' : health?.ready ? 'online' : '';
  const activeJobs = jobs.filter(active).reverse();
  const videoBusy = !!(
    sending ||
    switching ||
    status?.busy ||
    health?.jobs_in_progress ||
    health?.jobs_queued ||
    jobs.some((j) => active(j) || j.finishing)
  );
  async function executeLlm() {
    if (!llmConfigured || llmBusy || videoBusy || !draft.original.trim()) return;
    setExecuting(true);
    try {
      const { output } = await request<{ output: string }>('/launcher/llm/run', 'POST', {
        input: draft.original,
        context: llmContext,
      });
      setDraft((current) =>
        current.original === draft.original && current.output === draft.output
          ? { original: draft.original, output, useLlm: true, source: draft.original }
          : current,
      );
    } catch (e) {
      notify(errorMessage(e));
    } finally {
      setExecuting(false);
      void api
        .status()
        .then(setStatus)
        .catch(() => {});
    }
  }
  async function stopLlm() {
    setStoppingLlm(true);
    try {
      await request('/launcher/llm/stop', 'POST', {});
      setStatus(await api.status());
    } catch (e) {
      notify(errorMessage(e));
    } finally {
      setStoppingLlm(false);
    }
  }
  const page = useRef({ image, tab });
  if (page.current.image !== image || page.current.tab !== tab) page.current = { image, tab };
  async function usePicture(src: string, video: boolean, savedPath?: string) {
    try {
      const start = page.current;
      const response = await fetch(src);
      if (!response.ok) throw Error(tr('expired'));
      const blob = await response.blob();
      if (blob.type !== 'image/png') throw Error('Invalid PNG');
      const id = crypto.randomUUID(),
        file = new File([blob], savedPath?.split(/[\\/]/).pop() || 'tela-' + id + '.png', {
          type: 'image/png',
        });
      const target = workspaceStores(!video).useRefs.getState();
      target.set([
        ...target.items,
        {
          kind: 'picture',
          enabled: true,
          file,
          name: file.name,
          id,
          thumbUrl: URL.createObjectURL(file),
        },
      ]);
      if (start !== page.current) return;
      setImage(!video);
      setTab('generate');
    } catch (e) {
      notify(errorMessage(e));
    }
  }
  const pageJobs = jobs.filter((j) => historyKind(j) === (image ? 'image' : 'video'));
  const currentJobs = activeJobs.length ? activeJobs : pageJobs.slice(0, 1);
  const limit = image ? limits.image : limits.video;
  const historyJobs = pageJobs
    .filter((job) => job.status === 'completed' && !job.historyExcluded && !pendingJob(job))
    .slice(0, limit);
  const renderJob = (job: JobRecord) => {
    const same = historyKind(job) === (image ? 'image' : 'video');
    return (
      <JobCard
        key={job.localId}
        job={job}
        clock={clock}
        directory={historyKind(job) === 'image' ? imageState.directory : videoState.directory}
        busy={status?.busy}
        active={active(job)}
        canRestore={same && !executing}
        canReplay={same && !sending && inputLoaded && !llmBusy}
        saving={saving}
        metadata={metadataCheckbox()}
        notify={notify}
        usePicture={usePicture}
        restore={restore}
        submit={submit}
        save={save}
      />
    );
  };
  return (
    <>
      <header className="topbar">
        <div className="header-inner">
          <div className="header-left">
            <a className="brand" href="/">
              telaWebUI
            </a>
            <nav aria-label={tr('tabs')}>
              {[false, true].map((isImage) => (
                <button
                  key={String(isImage)}
                  disabled={!inputLoaded || executing || sending}
                  className={tab === 'generate' && image === isImage ? 'selected' : ''}
                  aria-current={tab === 'generate' && image === isImage ? 'page' : undefined}
                  onClick={() => {
                    setImage(isImage);
                    setTab('generate');
                  }}
                >
                  {tr(isImage ? 'imageTab' : 'generate')}
                </button>
              ))}
              <button
                className={tab === 'settings' ? 'selected' : ''}
                aria-current={tab === 'settings' ? 'page' : undefined}
                onClick={() => setTab('settings')}
              >
                {tr('settings')} {dirty && <span className="badge">{tr('unsaved')}</span>}
              </button>
            </nav>
          </div>
          <div className="header-right">
            <div className="top-meta">
              <span className={`status-dot ${engineState}`} />
              {engineState === 'loading'
                ? 'LOADING ENGINE'
                : engineState === 'online'
                  ? 'READY TO CREATE'
                  : 'ENGINE OFFLINE'}
            </div>
            <ResourceMeters memory={status?.memory} health={health} />
          </div>
        </div>
      </header>
      <main>
        {notice && (
          <div role="status" className="notice">
            <span>{notice}</span>
            <button aria-label={tr('dismiss')} onClick={dismissNotice}>
              ×
            </button>
          </div>
        )}
        {launchError && (
          <div role="alert" className="warning">
            {launchError}
          </div>
        )}
        <div hidden={tab !== 'generate'}>
          <div className="workspace" key={image ? 'image' : 'video'} inert={!inputLoaded}>
            <GenerationSettings
              image={image}
              params={params}
              patch={patch}
              generationPreset={generationPreset}
              presets={presets}
              loadPreset={loadPreset}
              editPreset={(preset) => {
                setImportedPreset(structuredClone(preset));
                setTab('settings');
              }}
              changeAdvanced={changeAdvanced}
              applyRestore={applyRestore}
              notify={notify}
              upscaleCatalog={upscaleCatalog}
            />
            <References
              key={String(image)}
              image={image}
              notify={notify}
              active={tab === 'generate'}
            />
            <PromptPanel
              image={image}
              params={params}
              patch={patch}
              draft={draft}
              setDraft={setDraft}
              setPrompt={setPrompt}
              promptArea={promptArea}
              insert={insert}
              refs={refs}
              missing={missing}
              setMissing={setMissing}
              llmConfigured={llmConfigured}
              llmBusy={llmBusy}
              videoBusy={videoBusy}
              stoppingLlm={stoppingLlm}
              executing={executing}
              executeLlm={executeLlm}
              sending={sending}
              ready={inputLoaded && !!generationPreset}
              queuing={jobs.some((j) => active(j) || j.finishing)}
              submit={submit}
              configuredDefaults={configuredDefaults}
            />
            <section className="panel current-jobs">
              <div className="section-title">
                <h2>
                  <Help topic="jobs">{tr('jobs')}</Help>
                </h2>
                <span className="counter">{activeJobs.length} active</span>
              </div>
              {!loaded ? (
                <p className="hint">{tr('loading')}</p>
              ) : currentJobs.length ? (
                <div className="current-job-list">{currentJobs.map(renderJob)}</div>
              ) : (
                <div className="empty-state">
                  <span>◇</span>
                  <p>{tr('emptyJobs')}</p>
                </div>
              )}
            </section>
          </div>
          <HistoryPanel
            image={image}
            historyJobs={historyJobs}
            limit={limit}
            renderJob={renderJob}
            loaded={loaded}
            saveDirectory={saveDirectory}
            directory={directory}
            setDirectory={setDirectory}
            setTab={setTab}
            notify={notify}
            autoSave={autoSave}
            setAutoSave={setAutoSave}
            embedMetadata={embedMetadata}
            metadataCheckbox={metadataCheckbox}
          />
        </div>
        {config && allPresets.length > 0 && (
          <div hidden={tab !== 'settings'}>
            <Settings
              upscaleCatalog={upscaleCatalog}
              onUpscaleSaved={setUpscaleCatalog}
              active={tab === 'settings'}
              llmContext={tab === 'settings' ? llmContext : undefined}
              config={config}
              presets={allPresets}
              status={status}
              onConfigSaved={setConfig}
              onPresetsChange={setPresets}
              onPresetSaved={onPresetSaved}
              limits={limits}
              onLimitsSaved={setLimits}
              onLlmSaved={(configured) =>
                setStatus((current) =>
                  current?.llm ? { ...current, llm: { ...current.llm, configured } } : current,
                )
              }
              notify={notify}
              dirtyChange={setDirty}
              importedPreset={importedPreset}
            />
          </div>
        )}
      </main>
      <footer className="engine-bar">
        <div className="engine-overview">
          <div>
            <span className={`status-dot ${engineState}`} />
            <strong>
              {engineState === 'loading'
                ? 'Loading'
                : engineState === 'online'
                  ? 'Ready'
                  : 'Offline'}
            </strong>
            <span>{health?.gpu || 'tela engine'}</span>
            <span>
              Queue {jobs.filter((j) => j.status === 'queued').length} · Active{' '}
              {jobs.filter((j) => j.status === 'in_progress' || j.status === 'submitting').length}
            </span>
            <span>
              {health?.version ? `tela v${health.version} / ` : ''}telaWebUI v{webuiVersion}
            </span>
          </div>
          <div className="toolbar">
            <button
              disabled={!health?.ready || activeJobs.length > 0 || llmBusy}
              onClick={() =>
                api
                  .free()
                  .then(() => notify(tr('releaseRequested')))
                  .catch((e) => notify(errorMessage(e)))
              }
            >
              {tr('release')}
            </button>
            <button
              disabled={stoppingLlm || (!status?.llm?.running && !llmBusy)}
              onClick={() => void stopLlm()}
            >
              {tr('stopLlama')}
            </button>
            <button
              disabled={
                llmBusy ||
                status?.external ||
                status?.busy ||
                switching ||
                (!status?.running && !generationPreset) ||
                jobs.some((j) => active(j) || j.finishing)
              }
              onClick={() => {
                if (status?.running) {
                  if (confirm(tr('stopConfirm')))
                    api
                      .stop(true)
                      .then(setStatus)
                      .catch((e) => notify(errorMessage(e)));
                } else {
                  if (generationPreset)
                    restart(generationPreset).catch((e) => notify(errorMessage(e)));
                }
              }}
            >
              {status?.running ? tr('stop') : tr('start')}
            </button>
            <button onClick={() => setShowLogs(!showLogs)}>
              {tr('logs')} {showLogs ? '▾' : '▴'}
            </button>
          </div>
        </div>
        {showLogs && <pre className="logs">{logs.join('\n') || tr('noLogs')}</pre>}
      </footer>
    </>
  );
}
