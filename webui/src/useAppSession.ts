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
  LauncherStatus,
  Health,
  UpscaleCatalog,
  SavedGeneration,
  JobRecord,
} from './types';
import { isActivePreset, presetInputs } from './presets.mjs';
import { initializeUserState } from './user-state.mjs';

export function useAppSession(image: boolean, notify: (s: string) => void) {
  const videoState = useGenerationWorkspace(false),
    imageState = useGenerationWorkspace(true);
  const [config, setConfig] = useState<Config>(),
    [allPresets, setPresets] = useState<Preset[]>([]),
    [status, setStatus] = useState<LauncherStatus>();
  const presets = useMemo(
    () => allPresets.filter((p) => (p.type === 'image') === image),
    [allPresets, image],
  );
  const [health, setHealth] = useState<Health>();
  const [limits, setLimits] = useState(defaultHistoryLimits);
  const [autoSave, setAutoSave] = useState(true),
    [embedMetadata, setEmbedMetadata] = useState(true);
  const [initError, setInitError] = useState('');
  const [inputLoaded, setInputLoaded] = useState(false);
  const [upscaleCatalog, setUpscaleCatalog] = useState<UpscaleCatalog>();

  const lifecycle = useJobLifecycle(
    { videoState, imageState, config, embedMetadata },
    inputLoaded ? limits : undefined,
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
        setEmbedMetadata(value.embed);
        setVideoDirectory(dir);
        try {
          setImageDirectory((await readState('image-directory')) as SaveDirectory | undefined);
        } catch (e) {
          notify(tr('inputRestore', errorMessage(e)));
        }
        try {
          if (value.imageGeneration) {
            const savedImage = await api.loadGeneration(value.imageGeneration);
            restoreImage(savedImage);
          }
        } catch (e) {
          notify(tr('inputRestore', errorMessage(e)));
        }
        loadHistory(records);
        if (saved)
          try {
            restoreVideo(saved);
          } catch (e) {
            notify(tr('inputRestore', errorMessage(e)));
          }
        if (value.errors.length) notify(tr('inputRestore', value.errors.join(' / ')));
        setInputLoaded(true);
      })
      .catch((e) => {
        notify(tr('historyLoad', errorMessage(e)));
        setAutoSave(false);
        setEmbedMetadata(false);
        loadHistory([]);
        setInputLoaded(true);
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
  useEffect(() => {
    let live = true;
    const poll = async () => {
      const [s, h] = await Promise.allSettled([api.status(), api.health()]);
      if (!live) return;
      if (s.status === 'fulfilled') setStatus(s.value);
      setHealth(h.status === 'fulfilled' ? h.value : undefined);
    };
    void poll();
    const timer = setInterval(() => void poll(), 4000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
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
    lifecycle,
    workspace,
    videoState,
    imageState,
    config,
    setConfig,
    allPresets,
    setPresets,
    presets,
    status,
    setStatus,
    health,
    limits,
    setLimits,
    autoSave,
    setAutoSave,
    embedMetadata,
    setEmbedMetadata,
    initError,
    inputLoaded,
    upscaleCatalog,
    setUpscaleCatalog,
    loadPreset,
    onPresetSaved,
  };
}
export type AppSession = ReturnType<typeof useAppSession>;
