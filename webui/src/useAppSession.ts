import { useEngineStatus } from './useLauncherPolling';
import { errorMessage } from './ui-utils';
import { useEffect, useState, useCallback, useMemo } from 'react';
import { api, request } from './api';
import { tr, setLocale, registerCatalogs } from './i18n.mjs';
import { upscaleEndpoint } from './Upscale';
import { useGenerationWorkspace } from './useGenerationWorkspace';
import { useJobLifecycle } from './useJobLifecycle';
import { defaultHistoryLimits } from '../../shared/history.mjs';
import { readState, type SaveDirectory } from './storage';
import type {
  Config,
  Preset,
  UpscaleCatalog,
  SavedGeneration,
  StoredGeneration,
  JobRecord,
} from './types';
import { isActivePreset, presetInputs } from './presets.mjs';
import { initializeUserState } from './user-state.mjs';

export function useAppSession(image: boolean, notify: (s: string) => void) {
  const videoState = useGenerationWorkspace(false),
    imageState = useGenerationWorkspace(true);
  const [config, setConfig] = useState<Config>(),
    [allPresets, setPresets] = useState<Preset[]>([]);
  const presets = useMemo(
    () => allPresets.filter((p) => (p.type === 'image') === image),
    [allPresets, image],
  );
  const { status, health, setStatus, refreshStatus } = useEngineStatus();
  const [limits, setLimits] = useState(defaultHistoryLimits);
  const [autoSave, setAutoSave] = useState(true),
    [videoPreview, setVideoPreview] = useState(true),
    [embedMetadata, setEmbedMetadata] = useState(true);
  const [initError, setInitError] = useState('');
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [imageSnapshot, setImageSnapshot] = useState<StoredGeneration>();
  const inputLoaded = sessionLoaded && (!image || !imageSnapshot);
  const [upscaleCatalog, setUpscaleCatalog] = useState<UpscaleCatalog>();

  const lifecycle = useJobLifecycle(
    { videoState, imageState, config, embedMetadata },
    sessionLoaded ? limits : undefined,
    notify,
  );
  const { loadHistory } = lifecycle;
  const {
    setDirectory: setVideoDirectory,
    restoreSaved: restoreVideo,
    setGenerationPreset: setVideoPreset,
  } = videoState;
  const {
    setDirectory: setImageDirectory,
    restoreSaved: restoreImage,
    restoreMedia: restoreImageMedia,
    setGenerationPreset: setImagePreset,
  } = imageState;
  const workspace = image ? imageState : videoState;
  const { initializedPreset, restoredInput, generationPreset } = workspace;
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
        setLimits(value.limits ?? defaultHistoryLimits);
        setAutoSave(auto);
        setVideoPreview(value.videoPreview);
        setEmbedMetadata(value.embed);
        setVideoDirectory(dir);
        try {
          setImageDirectory((await readState('image-directory')) as SaveDirectory | undefined);
        } catch (e) {
          notify(tr('inputRestore', errorMessage(e)));
        }
        if (value.imageGeneration) {
          try {
            const snapshot = value.imageGeneration as StoredGeneration;
            restoreImage({ ...snapshot, refs: [] });
            if (snapshot.refs.length) setImageSnapshot(snapshot);
          } catch (error) {
            notify(tr('inputRestore', errorMessage(error)));
          }
        }
        loadHistory(records);
        if (saved)
          try {
            restoreVideo(saved);
          } catch (e) {
            notify(tr('inputRestore', errorMessage(e)));
          }
        if (value.errors.length) notify(tr('inputRestore', value.errors.join(' / ')));
        setSessionLoaded(true);
      })
      .catch((e) => {
        notify(tr('historyLoad', errorMessage(e)));
        setAutoSave(false);
        setEmbedMetadata(false);
        loadHistory([]);
        setSessionLoaded(true);
      });
  }, [
    refresh,
    notify,
    loadHistory,
    setVideoDirectory,
    setImageDirectory,
    restoreVideo,
    restoreImage,
  ]);

  // Start once on the first image visit. Changing tabs must not restart a transfer.
  const [imageVisited, setImageVisited] = useState(false);
  useEffect(() => {
    if (image) setImageVisited(true);
  }, [image]);
  useEffect(() => {
    if (!imageVisited || !imageSnapshot) return;
    let live = true;
    void api
      .loadGeneration(imageSnapshot)
      .then((saved) => {
        if (live) restoreImageMedia(saved);
      })
      .catch((error) => {
        if (live) notify(tr('inputRestore', errorMessage(error)));
      })
      .finally(() => {
        if (live) setImageSnapshot(undefined);
      });
    return () => {
      live = false;
    };
  }, [imageVisited, imageSnapshot, restoreImageMedia, notify]);
  const videoForm = videoState.form,
    imageForm = imageState.form;
  const loadPreset = useCallback(
    (preset: Preset, keepInputs = false) => {
      const isImage = preset.type === 'image';
      const update = isImage ? setImagePreset : setVideoPreset;
      update(structuredClone(preset));
      if (keepInputs) return;
      const form = (isImage ? imageForm : videoForm).getState();
      form.setParams(presetInputs(form.params, preset));
    },
    [imageForm, videoForm, setImagePreset, setVideoPreset],
  );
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
  }, [
    inputLoaded,
    presets,
    config,
    generationPreset,
    loadPreset,
    initializedPreset,
    restoredInput,
  ]);

  return {
    generation: {
      image,
      workspace: {
        storedDraft: workspace.storedDraft,
        setDraft: workspace.setDraft,
        generationPreset,
        missing: workspace.missing,
        setMissing: workspace.setMissing,
        form: workspace.form,
        references: workspace.references,
        restoredInput,
      },
      status,
      health,
      refreshStatus,
      loadPreset,
      inputLoaded,
      upscaleCatalog,
      videoPreview,
      autoSave,
      embedMetadata,
      jobs: lifecycle.jobs,
      submitting: lifecycle.submitting,
    },
    settings: {
      preview: {
        enabled: videoPreview,
        ready: sessionLoaded,
        change(enabled: boolean) {
          setVideoPreview(enabled);
          api
            .savePreferences({ autoSave, videoPreview: enabled })
            .catch((error) => notify(errorMessage(error)));
        },
      },
      presets: allPresets,
      onPresetsChange: setPresets,
      onConfigSaved: setConfig,
      onLimitsSaved: setLimits,
      onPresetSaved,
      onUpscaleSaved: setUpscaleCatalog,
      onLlmSaved: (configured: boolean) =>
        setStatus((current) =>
          current?.llm ? { ...current, llm: { ...current.llm, configured } } : current,
        ),
    },
    lifecycle,
    sessionLoaded,
    directories: { video: videoState.directory, image: imageState.directory },
    directory: workspace.directory,
    setDirectory: workspace.setDirectory,
    generationPreset,
    config,
    presets,
    status,
    setStatus,
    health,
    limits,
    autoSave,
    setAutoSave,
    videoPreview,
    embedMetadata,
    setEmbedMetadata,
    initError,
    inputLoaded,
    upscaleCatalog,
    loadPreset,
  };
}
export type GenerationContext = ReturnType<typeof useAppSession>['generation'];
