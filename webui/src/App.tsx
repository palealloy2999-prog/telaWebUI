import {
  defaultHistoryLimits,
  retainJobs,
  pendingJob,
  historyKind,
} from '../../shared/history.mjs';
import { version as webuiVersion } from '../package.json';
import { Help } from './Help';
import {
  tr,
  setLocale,
  locale,
  subscribeLocale,
  advancedTopic,
  registerCatalogs,
} from './i18n.mjs';
import { useSyncExternalStore, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, request, toDataUri } from './api';
import { UpscaleControls, upscaleEndpoint, upscaleProblem } from './Upscale';
import type { UpscaleCatalog } from './types';
import { upscaleSize } from '../../shared/upscale.mjs';
import { References } from './References';
import { readSettingsMetadata } from './metadata-drop';
import { JobVideo } from './JobVideo';
import { ModelSummary } from './ModelSummary';
import { ResourceMeters } from './ResourceMeters';
import { Settings } from './Settings';
import samplers from './generated/samplers.json';
import { captureGeneration, restoreGenerationRefs } from './persistence.mjs';
import { isActivePreset, presetInputs } from './presets.mjs';
import { initializeUserState } from './user-state.mjs';
import {
  aspectRatios,
  megapixelChoices,
  imageMegapixelChoices,
  validWorkspaceResolution,
  restoreResolution,
  resolutionFor,
  framesForSeconds,
  submissionParams,
  seedWarning,
  schedule,
  scheduledParams,
  formatSeconds,
  remainingSeconds,
  generationStage,
  isUpscaling,
  timingRows,
  formDefaults,
} from './generation.mjs';
import {
  advancedKeys,
  imageKeys,
  generationModes,
  workspaceParams,
  promptContext,
  sceneTemplate,
  switchTemplate,
  modeRefs,
  buildRequest,
  matchRefs,
  referenceTokens,
  refWarnings,
  requestPreview,
} from './request.mjs';
import {
  initialParams,
  initialImageParams,
  useForm as videoForm,
  useJobs,
  useRefs as videoRefs,
  useImageForm,
  useImageRefs,
} from './store';
import { chooseDirectory, readState, saveJob } from './storage';
import type { SaveDirectory } from './storage';
import type {
  Config,
  PromptDraft,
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
const originalDraft = (original: string): PromptDraft => ({ original, output: '', useLlm: false });
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));
const statusNames = () => ({
  submitting: tr('sending'),
  queued: tr('waiting'),
  in_progress: tr('generating'),
  completed: tr('complete'),
  failed: tr('failed'),
});
function useWorkspace(image: boolean) {
  const [storedDraft, setDraft] = useState(() =>
    originalDraft(image ? '' : sceneTemplate(videoForm.getState().params)),
  );
  const [generationPreset, setGenerationPreset] = useState<Preset>();
  const [missing, setMissing] = useState<JobRecord['refs']>([]);
  const [directory, setDirectory] = useState<SaveDirectory>();
  const restoredInput = useRef(false),
    initializedPreset = useRef(false);
  return {
    storedDraft,
    setDraft,
    generationPreset,
    setGenerationPreset,
    missing,
    setMissing,
    directory,
    setDirectory,
    restoredInput,
    initializedPreset,
  };
}
export default function App() {
  useSyncExternalStore(subscribeLocale, locale);
  const [image, setImage] = useState(false);
  const videoState = useWorkspace(false),
    imageState = useWorkspace(true);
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
  const useForm = image ? useImageForm : videoForm,
    useRefs = image ? useImageRefs : videoRefs;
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
  const videoInput = videoForm();
  const imageInput = useImageForm();
  const { params, setParams } = image ? imageInput : videoInput;
  const mpxChoices = image ? imageMegapixelChoices : megapixelChoices;
  const [upscaleCatalog, setUpscaleCatalog] = useState<UpscaleCatalog>();
  const template = sceneTemplate(params);

  const llmConfigured = !!status?.llm?.configured;
  const llmHint = llmConfigured ? undefined : tr('llmSetup');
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
  const stale = draft.source !== undefined && draft.original !== draft.source;
  function setPrompt(value: string) {
    setDraft(draft.useLlm ? { ...draft, output: value } : { ...draft, original: value });
  }
  const refs = useRefs((s) => s.items),
    jobs = useJobs((s) => s.items),
    loaded = useJobs((s) => s.loaded);
  const promptArea = useRef<HTMLTextAreaElement>(null);
  const selectedPreset = generationPreset?.name || '';
  const configuredDefaults = formDefaults(generationPreset?.defaults);
  const effectiveSchedule = schedule(params, generationPreset);
  const mode = params.mode ?? 'Ref2VA';
  const effectiveRefs = modeRefs(refs, mode, params.audio, params.frames);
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
            if (savedImage.params.mode === 'Image' && savedImage.preset?.type === 'image') {
              useImageRefs
                .getState()
                .set(
                  (restoreGenerationRefs(savedImage) as RefItem[]).filter(
                    (r) => r.kind === 'picture',
                  ),
                );
              useImageForm.getState().setParams(savedImage.params);
              imageState.setDraft(savedImage.draft ?? originalDraft(savedImage.prompt));
              imageState.setGenerationPreset(savedImage.preset);
              imageState.restoredInput.current = true;
            }
          }
        } catch (e) {
          notify(tr('inputRestore', errorMessage(e)));
        }
        setLimits(value.limits ?? defaultHistoryLimits);
        setAutoSave(auto ?? true);
        setEmbedMetadata(value.embed);
        if (saved) {
          try {
            const restoredRefs = restoreGenerationRefs(saved) as RefItem[];
            videoState.setDraft(
              saved.draft ??
                originalDraft(saved.prompt.trim() ? saved.prompt : sceneTemplate(saved.params)),
            );
            videoForm.getState().setParams(saved.params);
            videoRefs.getState().set(restoredRefs);
            videoState.restoredInput.current = true;
          } catch (e) {
            notify(tr('inputRestore', errorMessage(e)));
          }
        }
        if (saved?.preset) {
          videoState.setGenerationPreset(saved.preset);
        }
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
    const form = (isImage ? useImageForm : videoForm).getState();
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
      !j.historyExcluded && !pendingJob(j) && limits[historyKind(j)] === 0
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
        const isImage = job.preset?.type === 'image',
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
  function restore(job: JobRecord): RefItem[] | null {
    if (job.preset) loadPreset(job.preset, true);
    setDraft(job.draft ?? originalDraft(job.prompt));
    setParams(restoreResolution(workspaceParams(structuredClone(job.params), image), image, jobs));
    const matches = matchRefs(job.refs, useRefs.getState().items) as (RefItem | null)[];
    const absent = job.refs.filter((m, i) => m.enabled && !matches[i]);
    setMissing(absent);
    setTab('generate');
    // Keep additional dropped files so missing references can be reattached without losing them.
    const matched = matches.filter((r): r is RefItem => !!r);
    const ids = new Set(matched.map((r) => r.id));
    useRefs.getState().set([
      ...matched,
      ...useRefs
        .getState()
        .items.filter((r) => !ids.has(r.id))
        .map((r) => ({ ...r, enabled: false })),
    ]);
    if (absent.length) {
      notify(tr('missingFiles', absent.map((r) => r.name).join(', ')));
      return null;
    }
    return matched;
  }
  function importMetadata(metadata: ImportedMetadata) {
    if (metadata.preset) loadPreset(metadata.preset, true);
    setDraft(metadata.draft ?? originalDraft(metadata.prompt));
    setParams({
      ...(image ? initialImageParams() : initialParams()),
      aspectRatio: undefined,
      megapixels: undefined,
      ...restoreResolution(workspaceParams(metadata.params, image), image, jobs),
      seedMode: 'fix',
    });
    restoredInput.current = true;
    const matches = matchRefs(metadata.refs, useRefs.getState().items) as (RefItem | null)[];
    const absent = metadata.refs.filter((ref, i) => ref.enabled && !matches[i]);
    setMissing(absent);
    const found = matches.filter((ref): ref is RefItem => !!ref);
    const ids = new Set(found.map((ref) => ref.id));
    useRefs.getState().set([
      ...found,
      ...useRefs
        .getState()
        .items.filter((ref) => !ids.has(ref.id))
        .map((ref) => ({ ...ref, enabled: false })),
    ]);
    setTab('generate');
    notify(tr('metaRestored') + (absent.length ? ' ' + tr('addMissing') : ''));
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
      const selected = modeRefs(inputRefs, inputParams.mode, inputParams.audio, inputParams.frames);
      const preset = job?.preset || generationPreset;
      if (inputParams.upscale) {
        const issue = upscaleProblem(inputParams.upscale, upscaleCatalog);
        if (issue) throw new Error(issue);
      }
      if (!preset) throw new Error(tr('loadPreset'));
      if ((preset.type === 'image') !== image || (inputParams.mode === 'Image') !== image)
        throw new Error(tr('loadPreset'));
      if (!validWorkspaceResolution(inputParams, image)) throw new Error(tr('invalidSize'));
      const formParams = submissionParams(
        workspaceParams(inputParams, image),
        formDefaults(preset.defaults),
        !!job,
      );
      inputParams = scheduledParams(formParams, preset);
      buildRequest(inputPrompt, inputParams, [], selected);
      const enabled = selected.filter((r) => r.enabled);
      const estimated =
        enabled.reduce((sum, r) => sum + Math.ceil(r.file.size / 3) * 4 + 200, 0) +
        inputPrompt.length * 4;
      if (estimated > 256 * 1024 * 1024) throw new Error(tr('largeRefs'));
      if (estimated > 220 * 1024 * 1024 && !confirm(tr('largeConfirm'))) return;
      await api.saveGeneration({
        ...captureGeneration(inputPrompt, formParams, inputRefs),
        draft: inputDraft,
        preset: job?.preset || generationPreset,
      });
      const dataRefs = await Promise.all(enabled.map((r) => toDataUri(r.file)));
      const payload = buildRequest(inputPrompt, inputParams, dataRefs, selected);
      if (new Blob([JSON.stringify(payload)]).size > 256 * 1024 * 1024)
        throw new Error(tr('largeBody'));
      record = {
        localId: crypto.randomUUID(),
        status: 'submitting',
        progress: 0,
        elapsedS: 0,
        createdAt: Date.now(),
        prompt: inputPrompt,
        draft: inputDraft,
        params: structuredClone(inputParams),
        requestParameters: requestPreview(payload),
        refs: selected.map((r) => ({
          id: r.id,
          name: r.name,
          kind: r.kind,
          enabled: r.enabled,
          sourcePath: r.sourcePath || r.file.webkitRelativePath || r.name,
          hasAudio: r.hasAudio,
          bytes: r.file.size,
          lastModified: r.file.lastModified,
          width: r.width,
          height: r.height,
          durationS: r.durationS,
        })),
        managed: true,
        temporaryAvailable: true,
        presetName: status?.external ? tr('external') : generationPreset?.name || '',
        preset: structuredClone(job?.preset || generationPreset),
        version: health?.version,
        serverGeneration: status?.generation,
      };
      useJobs.getState().add(record);
      const queued = await api.enqueue(record, preset, payload, autoSave, embedMetadata);
      if (!job) {
        const latest = useForm.getState().params;
        if (latest.seed === params.seed && latest.seedMode === params.seedMode)
          setParams({ ...latest, seed: formParams.seed });
      }
      useJobs.getState().update(record.localId, queued);
      setMissing([]);
      notify(tr('queued'));
    } catch (e) {
      if (record)
        useJobs.getState().update(record.localId, { status: 'failed', error: errorMessage(e) });
      notify(errorMessage(e));
    } finally {
      setSending(false);
    }
  }
  const promptRefs = effectiveRefs.filter((r) => !r.role);
  const warnings = refWarnings(
    mode === 'I2VA' && effectiveRefs.some((r) => r.role === 'First')
      ? prompt.replaceAll('<Picture 1>', '')
      : prompt,
    promptRefs,
    params,
  );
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
  async function usePicture(src: string, video: boolean, savedPath?: string) {
    try {
      const response = await fetch(src);
      if (!response.ok) throw Error(tr('expired'));
      const blob = await response.blob();
      if (blob.type !== 'image/png') throw Error('Invalid PNG');
      const id = crypto.randomUUID(),
        file = new File([blob], savedPath?.split(/[\\/]/).pop() || 'tela-' + id + '.png', {
          type: 'image/png',
        });
      const target = (video ? videoRefs : useImageRefs).getState();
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
      setImage(!video);
      setTab('generate');
    } catch (e) {
      notify(errorMessage(e));
    }
  }
  const pageJobs = jobs.filter((j) => (j.preset?.type === 'image') === image);
  const currentJobs = activeJobs.length ? activeJobs : pageJobs.slice(0, 1);
  const limit = image ? limits.image : limits.video;
  const historyJobs = pageJobs
    .filter((job) => job.status === 'completed' && !job.historyExcluded && !pendingJob(job))
    .slice(0, limit);
  const renderJob = (job: JobRecord) => {
    const still = job.preset?.type === 'image';
    const upscaling = isUpscaling(job);
    const wallMs = job.result?.tela?.wall_ms;
    const timings = timingRows(job.result?.tela ?? {});
    let elapsed =
      job.elapsedS > 0
        ? job.elapsedS
        : typeof wallMs === 'number'
          ? wallMs / 1000
          : job.status === 'in_progress'
            ? 0
            : undefined;
    if (job.status === 'in_progress' && job.elapsedUpdatedAt && !job.connectionError)
      elapsed = job.elapsedS + Math.max(0, (clock - job.elapsedUpdatedAt) / 1000);
    return (
      <article key={job.localId} className="panel job-card">
        <div className="section-title">
          <span className={`job-status ${job.status}`}>
            {upscaling
              ? tr('upscaling')
              : job.status === 'in_progress'
                ? still
                  ? tr('generating')
                  : generationStage(job.progress, job.params.steps)
                : statusNames()[job.status]}
          </span>
          <small>{new Date(job.createdAt).toLocaleString(locale())}</small>
        </div>
        <div className="job-duration">
          {job.status === 'in_progress' ? (
            <>
              <span>
                {tr('elapsed')}
                {formatSeconds(elapsed)}
              </span>
              {!still && !upscaling && (
                <span title={tr('etaTip')}>
                  {tr('eta')}
                  {formatSeconds(remainingSeconds(elapsed ?? 0, job.progress))}
                </span>
              )}
            </>
          ) : job.status === 'completed' ? (
            <span>
              {tr('total')}
              {formatSeconds(elapsed)}
            </span>
          ) : job.status === 'failed' ? (
            <span>
              {tr('runtimeTime')}
              {formatSeconds(elapsed)}
            </span>
          ) : status?.busy && job.status === 'submitting' ? (
            <span>
              <span className="status-dot loading" aria-hidden="true" />
              {tr('starting')}
            </span>
          ) : (
            <span>{tr('waitingJob')}</span>
          )}
        </div>
        {job.status === 'completed' && job.telaJobId ? (
          <JobVideo
            job={job}
            directory={still ? imageState.directory : videoState.directory}
            onUse={usePicture}
          />
        ) : job.status === 'in_progress' ? (
          <div className="job-progress">
            {upscaling || still ? (
              <progress aria-label={tr(still ? 'generating' : 'upscaling')} />
            ) : (
              <>
                <progress max="100" value={job.progress} />
                <span>{Math.round(job.progress)}%</span>
              </>
            )}
          </div>
        ) : null}
        {job.finishing && <p className="hint">{tr('savingAuto')}</p>}
        {job.saveError && (
          <p className="inline-warning">
            {tr('saveFailed')} {job.saveError}
          </p>
        )}
        {job.error && <p className="inline-warning">{job.error}</p>}
        {job.connectionError && active(job) && <p className="hint">{job.connectionError}</p>}
        <p className="job-prompt">{job.prompt}</p>
        <div className="job-meta">
          {job.params.mode && <span>{job.params.mode}</span>}
          <span>
            {job.params.size} {!still && '· ' + job.params.frames + 'f'}
            {job.params.upscale &&
              ' → ' + upscaleSize(job.params.size, job.params.upscale.scale) + ' px'}
          </span>
          <span>
            seed {job.params.seed}
            {job.params.seed === 0 && tr('unreproducible')}
          </span>
          {job.params.steps != null && (
            <span title={job.params.advanced?.knots}>
              {job.params.steps} steps{job.params.advanced?.knots && ' · knots'}
            </span>
          )}
          <span>{job.preset?.label || job.presetName}</span>
        </div>
        {timings.length > 0 && (
          <details>
            <summary>{tr('timings')}</summary>
            <div className="timings">
              {timings.map(([label, value]) => (
                <span key={label}>
                  {label} <b>{value}</b>
                </span>
              ))}
            </div>
          </details>
        )}
        <div className="toolbar">
          <button disabled={executing || still !== image} onClick={() => restore(job)}>
            {tr('restore')}
          </button>
          <button
            disabled={
              still !== image || sending || !inputLoaded || llmBusy || job.params.seed === 0
            }
            title={job.params.seed === 0 ? seedWarning() : undefined}
            onClick={() => void submit(job)}
          >
            {tr('rerun')}
          </button>
          {job.status === 'completed' && (
            <>
              <button
                disabled={saving === job.localId || job.finishing}
                onClick={() => void save(job)}
              >
                {saving === job.localId ? tr('saving') : tr('save')}
              </button>
              {metadataCheckbox()}
            </>
          )}
          {active(job) && (job.managed || job.telaJobId) && (
            <button
              className="danger"
              onClick={() =>
                (job.managed ? api.cancelQueued(job.localId) : api.cancel(job.telaJobId!))
                  .then(() => notify(tr('abortRequested')))
                  .catch((e) => notify(errorMessage(e)))
              }
            >
              {job.status === 'queued' ? tr('cancelQueue') : tr('abort')}
            </button>
          )}
        </div>
        {job.savedPath && <small className="saved">{tr('savedMark')}</small>}
        <details>
          <summary>{tr('parameters')}</summary>
          <pre>
            {JSON.stringify(
              {
                params: job.params,
                refs: job.refs,
                preset: job.preset,
                version: job.version,
              },
              null,
              2,
            )}
          </pre>
        </details>
        <details>
          <summary>{tr('request')}</summary>
          {job.requestParameters ? (
            <pre>{JSON.stringify(job.requestParameters, null, 2)}</pre>
          ) : (
            <p className="hint">{tr('noRequest')}</p>
          )}
        </details>
      </article>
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
            <aside
              className="panel parameters"
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes('Files')) event.preventDefault();
              }}
              onDrop={(event) => {
                if (!event.dataTransfer.files.length) return;
                event.preventDefault();
                event.stopPropagation();
                const files = Array.from(event.dataTransfer.files);
                void (async () => {
                  for (const file of files) {
                    try {
                      const metadata = await readSettingsMetadata(file, image);
                      if (metadata) importMetadata(metadata);
                    } catch (error) {
                      notify(tr('metaFailed', file.name, errorMessage(error)));
                    }
                  }
                })();
              }}
            >
              <div className="section-title">
                <h2>
                  <Help topic={image ? 'imageGeneration' : 'generation'}>{tr('generation')}</Help>
                </h2>
                <span className="counter">{image ? 'IMAGE' : 'VIDEO'}</span>
              </div>
              <div className="preset-box">
                <span className="eyebrow">
                  <Help topic="preset">PRESET</Help>
                </span>
                <select
                  aria-label={tr('applyPreset')}
                  value={selectedPreset}
                  onChange={(e) => {
                    const preset = presets.find((p) => p.name === e.target.value);
                    if (preset) loadPreset(preset);
                  }}
                >
                  <option value="" disabled>
                    {tr('choosePreset')}
                  </option>
                  {generationPreset && !presets.some((p) => p.name === generationPreset.name) && (
                    <option value={generationPreset.name}>{generationPreset.label}</option>
                  )}
                  {presets.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <div className="toolbar">
                  <button
                    disabled={!presets.some((p) => p.name === selectedPreset)}
                    onClick={() => {
                      const preset = presets.find((p) => p.name === selectedPreset);
                      if (!preset) return;
                      setImportedPreset(structuredClone(preset));
                      setTab('settings');
                    }}
                  >
                    Edit
                  </button>
                </div>
                <ModelSummary preset={generationPreset} checkpoint={params.model} />
              </div>
              {!image && (
                <label>
                  <Help topic="mode">Mode</Help>
                  <select value={mode} onChange={(e) => patch({ mode: e.target.value })}>
                    {generationModes.map((name) => (
                      <option key={name}>{name}</option>
                    ))}
                  </select>
                </label>
              )}
              <div className="two-col">
                <label>
                  <Help topic="aspect">Aspect Ratio</Help>
                  <select
                    value={params.aspectRatio || ''}
                    onChange={(e) => {
                      const aspectRatio = e.target.value,
                        megapixels = params.megapixels ?? (image ? 4 : 0.6);
                      patch({
                        aspectRatio,
                        megapixels,
                        size: resolutionFor(aspectRatio, megapixels),
                      });
                    }}
                  >
                    {!params.aspectRatio && (
                      <option value="" disabled>
                        {tr('historySize')}
                      </option>
                    )}
                    {aspectRatios.map(([ratio, label]) => (
                      <option key={ratio} value={ratio}>
                        {ratio} {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <Help topic="mpx">Mpx</Help>
                  <select
                    value={params.megapixels ?? ''}
                    onChange={(e) => {
                      const megapixels = Number(e.target.value),
                        aspectRatio = params.aspectRatio || (image ? '1:1' : '16:9');
                      patch({
                        aspectRatio,
                        megapixels,
                        size: resolutionFor(aspectRatio, megapixels),
                      });
                    }}
                  >
                    {params.megapixels === undefined && (
                      <option value="" disabled>
                        {tr('historySize')}
                      </option>
                    )}
                    {mpxChoices.map((mp) => (
                      <option key={mp} value={mp}>
                        {image ? mp.toFixed(2) : Number.isInteger(mp) ? mp.toFixed(1) : mp}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <output className="hint resolution-output" aria-label={tr('resolution')}>
                {params.size.replace('x', ' × ')} px
              </output>
              {!image && (
                <div className="compact-field">
                  <label>
                    <Help topic="duration">Duration (s)</Help>
                    <input
                      type="number"
                      min="4"
                      max="120"
                      step="1"
                      value={params.durationS ?? Number((params.frames / 24).toFixed(3))}
                      onChange={(e) => {
                        const durationS = Math.min(120, Number(e.target.value));
                        if (Number.isFinite(durationS) && durationS >= 0)
                          patch({ durationS, frames: framesForSeconds(durationS) });
                      }}
                    />
                  </label>
                  <output className="hint" aria-label="Frames">
                    {params.frames} frames
                  </output>
                </div>
              )}
              <div className="compact-field">
                <label>
                  <Help topic="seed">Seed</Help>
                  <input
                    type="number"
                    min="1"
                    max="4294967295"
                    step="1"
                    value={params.seed}
                    onChange={(e) => patch({ seed: Number(e.target.value) })}
                  />
                </label>
                <select
                  aria-label={tr('seedMode')}
                  value={params.seedMode || 'fix'}
                  onChange={(e) =>
                    patch({ seedMode: e.target.value as GenerateParams['seedMode'] })
                  }
                >
                  <option value="increment">increment</option>
                  <option value="decrement">decrement</option>
                  <option value="random">random</option>
                  <option value="fix">fix</option>
                </select>
              </div>
              {params.seed === 0 && <p className="inline-warning">{seedWarning()}</p>}
              <div className="two-col">
                {(['steps', 'cfg'] as const).map((key) => (
                  <label key={key}>
                    <Help topic={key}>{key.toUpperCase()}</Help>
                    <input
                      type="number"
                      step="1"
                      min={key === 'cfg' ? '0' : '1'}
                      placeholder={image && key === 'steps' ? 'Auto' : undefined}
                      disabled={key === 'steps' && !!effectiveSchedule.knots}
                      value={
                        key === 'steps' && effectiveSchedule.knots
                          ? (effectiveSchedule.steps ?? '')
                          : (params[key] ??
                            (image && key === 'steps' ? '' : configuredDefaults[key]))
                      }
                      onChange={(e) =>
                        patch({ [key]: e.target.value ? +e.target.value : undefined })
                      }
                    />
                  </label>
                ))}
              </div>
              {effectiveSchedule.knots && (
                <p className={effectiveSchedule.error ? 'inline-warning' : 'hint'}>
                  {effectiveSchedule.error || 'knots · ' + effectiveSchedule.knots}
                </p>
              )}
              <label>
                <Help topic="sampler">Sampler</Help>
                <select
                  value={params.sampler || configuredDefaults.sampler}
                  onChange={(e) => patch({ sampler: e.target.value })}
                >
                  {params.sampler && !samplers.includes(params.sampler) && (
                    <option value={params.sampler}>{params.sampler}</option>
                  )}
                  {samplers.map((sampler) => (
                    <option key={sampler} value={sampler}>
                      {sampler}
                    </option>
                  ))}
                </select>
              </label>
              {!image && (
                <label>
                  <Help topic="audio">Audio</Help>
                  <select
                    value={params.audio}
                    onChange={(e) => patch({ audio: e.target.value as GenerateParams['audio'] })}
                  >
                    <option value="generate">generate</option>
                    <option value="forced">forced</option>
                    <option value="none">none</option>
                  </select>
                </label>
              )}
              <label>
                <Help topic="spark">Spark</Help>
                <select
                  value={params.spark ? 'on' : 'off'}
                  onChange={(e) => patch({ spark: e.target.value === 'on' })}
                >
                  <option value="on">{tr('enabled')}</option>
                  <option value="off">{tr('disabled')}</option>
                </select>
              </label>
              {!image && (
                <UpscaleControls
                  params={params}
                  catalog={upscaleCatalog}
                  change={(upscale) => {
                    const advanced = { ...params.advanced };
                    delete advanced.upscaler;
                    patch({ upscale, advanced });
                  }}
                />
              )}
              <details>
                <summary>
                  <Help topic="advanced">Advanced Parameters</Help>
                </summary>
                {[
                  ...(image ? imageKeys : advancedKeys).filter((key) =>
                    key === 'upscaler'
                      ? !!params.advanced.upscaler
                      : key !== 'pins' || mode === 'Ref2VA',
                  ),
                  ...Object.keys(params.advanced).filter((key) => !advancedKeys.includes(key)),
                ].map((key) => (
                  <div key={key}>
                    <label>
                      <Help topic={advancedTopic(key)}>{key}</Help>
                      <input
                        placeholder={tr('unset')}
                        value={params.advanced[key] || ''}
                        onChange={(e) => changeAdvanced(key, e.target.value)}
                      />
                    </label>
                    {!advancedKeys.includes(key) && (
                      <p className="hint">
                        {' '}
                        {tr('unsupported')}{' '}
                        <button type="button" onClick={() => changeAdvanced(key, '')}>
                          {tr('remove')}
                        </button>
                      </p>
                    )}
                  </div>
                ))}
              </details>
            </aside>
            <References
              key={String(image)}
              image={image}
              notify={notify}
              active={tab === 'generate'}
            />
            <section className="panel prompt-panel">
              <div className="section-title">
                <h2>
                  <Help topic={image ? 'imagePrompt' : 'scene'}>
                    {tr(image ? 'imagePrompt' : 'scene')}
                  </Help>
                </h2>
                <span className="counter">{prompt.length.toLocaleString()} chars</span>
              </div>
              <nav className="prompt-tabs" aria-label={tr('activePrompt')}>
                <button
                  className={!draft.useLlm ? 'selected' : ''}
                  aria-pressed={!draft.useLlm}
                  onClick={() => setDraft({ ...draft, useLlm: false })}
                >
                  {tr('input')}
                </button>
                <button
                  className={draft.useLlm ? 'selected' : ''}
                  disabled={!llmConfigured}
                  title={llmHint}
                  aria-pressed={draft.useLlm}
                  onClick={() => setDraft({ ...draft, useLlm: true })}
                >
                  LLM
                  {stale && (
                    <span className="prompt-stale" title={tr('stale')}>
                      {' '}
                      ●
                    </span>
                  )}
                </button>
              </nav>
              <div className="toolbar prompt-tools">
                {!image && !draft.useLlm && (
                  <button
                    disabled={executing}
                    onClick={() => setPrompt(prompt ? `${prompt}\n\n${template}` : template)}
                  >
                    {tr('template')}
                  </button>
                )}
                <button
                  className="llm-execute"
                  title={llmHint}
                  disabled={!llmConfigured || llmBusy || videoBusy || !draft.original.trim()}
                  onClick={() => void executeLlm()}
                >
                  {llmBusy ? (
                    <>
                      <span className="status-dot loading" />
                      {stoppingLlm ? tr('stopping') : tr('running')}
                    </>
                  ) : draft.useLlm ? (
                    tr('llmAgain')
                  ) : (
                    tr('llmRun')
                  )}
                </button>
              </div>
              {stale && draft.useLlm && <span className="prompt-stale">{tr('stale')}</span>}
              <textarea
                ref={promptArea}
                readOnly={executing}
                aria-label={draft.useLlm ? tr('llmOutput') : tr('input')}
                className="prompt-input"
                spellCheck={false}
                placeholder={tr(image ? 'imagePrompt' : 'sceneHint')}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
              <div className="tokens">
                {referenceTokens(promptRefs, params).map((token) => (
                  <button key={token} disabled={executing} onClick={() => insert(token)}>
                    {token}
                  </button>
                ))}
              </div>
              {warnings.map((w) => (
                <p key={w} className="inline-warning">
                  △ {w}
                </p>
              ))}
              {missing.length > 0 && (
                <p className="inline-warning">
                  {tr('missing')} {missing.map((r) => r.name).join(', ')}{' '}
                  <button onClick={() => setMissing([])}>{tr('keep')}</button>
                </p>
              )}
              <details>
                <summary>
                  <Help topic="negative">{tr('negative')}</Help>
                </summary>
                {(params.cfg ?? configuredDefaults.cfg) <= 1 && (
                  <p className="hint">{tr('cfgHint')}</p>
                )}
                <textarea
                  rows={3}
                  value={params.promptNeg || ''}
                  onChange={(e) => patch({ promptNeg: e.target.value })}
                />
              </details>
              <div className="generate-actions">
                <span className="hint">
                  {tr('use')} <b>{draft.useLlm ? 'LLM' : tr('input')}</b>
                </span>
                <div className="toolbar">
                  <button
                    className="primary"
                    disabled={
                      !inputLoaded || !generationPreset || sending || llmBusy || !prompt.trim()
                    }
                    onClick={() => void submit()}
                  >
                    {sending
                      ? 'Submitting…'
                      : jobs.some((j) => active(j) || j.finishing)
                        ? 'Add to Queue'
                        : 'Run'}
                  </button>
                </div>
              </div>
            </section>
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
          <section className="history">
            <div className="section-title">
              <div>
                <p className="eyebrow">YOUR CREATIONS</p>
                <h2>
                  <Help topic="history">{tr('history')}</Help>{' '}
                  <span className="counter">{historyJobs.length}</span>
                </h2>
              </div>
              <div className="toolbar">
                <button
                  className="save-destination"
                  title={saveDirectory ? tr('dirSettings') : tr('chooseDir')}
                  onClick={() =>
                    saveDirectory
                      ? setTab('settings')
                      : chooseDirectory(image)
                          .then((dir) => {
                            setDirectory(dir);
                            notify(tr('dirSaved'));
                          })
                          .catch((e) => notify(errorMessage(e)))
                  }
                >
                  {saveDirectory ? tr('dir') : directory ? tr('dirChange') : tr('dirSelect')}
                </button>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={autoSave}
                    onChange={(e) => {
                      setAutoSave(e.target.checked);
                      api
                        .savePreferences({ autoSave: e.target.checked, embedMetadata })
                        .catch((e) => notify(errorMessage(e)));
                    }}
                  />
                  <Help topic="autoSave">{tr('autoSave')}</Help>
                </label>
                {metadataCheckbox()}
              </div>
            </div>
            {!loaded ? (
              <p>{tr('loadHistory')}</p>
            ) : !historyJobs.length ? (
              <div className="empty-state">
                <span>◇</span>
                <h3>{tr('emptyHistory')}</h3>
                <p>{limit ? tr('historyHint') : tr('historyDisabled')}</p>
              </div>
            ) : (
              <div className="job-grid">{historyJobs.map(renderJob)}</div>
            )}
          </section>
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
