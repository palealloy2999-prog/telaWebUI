import { useEffect, useState } from 'react';
import { LlmSettings } from './LlmSettings';
import { LanguageSettings } from './LanguageSettings';
import { CacheSettings } from './CacheSettings';
import { UpscaleSettings } from './Upscale';
import type { HistoryLimits, UpscaleCatalog } from './types';
import type { promptContext } from './request.mjs';
import './settings.css';
import type { Config, LauncherStatus, Preset } from './types';

import { RuntimeSettings, type PreviewPreference } from './RuntimeSettings';
import { PresetSettings } from './PresetSettings';
import { HistorySettings } from './HistorySettings';
export function Settings({
  preview,
  modelLocked,
  upscaleCatalog,
  onUpscaleSaved,
  active,
  llmContext,
  config,
  presets,
  status,
  onConfigSaved,
  onPresetsChange,
  onPresetSaved,
  limits,
  onLimitsSaved,
  onLlmSaved,
  notify,
  dirtyChange,
  importedPreset,
}: {
  preview: PreviewPreference;
  modelLocked: boolean;
  llmContext?: ReturnType<typeof promptContext>;
  active: boolean;
  upscaleCatalog?: UpscaleCatalog;
  onUpscaleSaved: (data: UpscaleCatalog) => void;
  config: Config;
  presets: Preset[];
  status?: LauncherStatus;
  onConfigSaved: (config: Config) => void;
  onPresetsChange: (presets: Preset[]) => void;
  onPresetSaved: (preset: Preset) => void;
  limits: HistoryLimits;
  onLimitsSaved: (next: HistoryLimits) => void;
  onLlmSaved: (configured: boolean) => void;
  notify: (s: string) => void;
  dirtyChange: (b: boolean) => void;
  importedPreset?: Preset;
}) {
  const [working, setWorking] = useState(false);
  const [llmDirty, setLlmDirty] = useState(false);
  const [upscaleDirty, setUpscaleDirty] = useState(false);
  const [runtimeDirty, setRuntimeDirty] = useState(false),
    [presetDirty, setPresetDirty] = useState(false),
    [limitsDirty, setLimitsDirty] = useState(false);
  const dirty = runtimeDirty || presetDirty || llmDirty || upscaleDirty || limitsDirty;
  useEffect(() => {
    dirtyChange(dirty);
  }, [dirty, dirtyChange]);
  async function run(task: () => Promise<void>) {
    setWorking(true);
    try {
      await task();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setWorking(false);
    }
  }
  const common = { notify, working, run };
  return (
    <div className="settings-grid">
      <div className="runtime-settings">
        <RuntimeSettings
          preview={preview}
          modelLocked={modelLocked}
          {...common}
          config={config}
          presets={presets}
          status={status}
          onConfigSaved={onConfigSaved}
          dirtyChange={setRuntimeDirty}
        />
        <UpscaleSettings
          catalog={upscaleCatalog}
          onSaved={onUpscaleSaved}
          dirtyChange={setUpscaleDirty}
          notify={notify}
        />
        <LlmSettings
          modelRoot={config.comfyModels}
          context={llmContext}
          notify={notify}
          dirtyChange={setLlmDirty}
          onSaved={onLlmSaved}
        />
      </div>
      <div className="preset-settings">
        <PresetSettings
          {...common}
          config={config}
          presets={presets}
          status={status}
          onPresetsChange={onPresetsChange}
          onPresetSaved={onPresetSaved}
          importedPreset={importedPreset}
          dirtyChange={setPresetDirty}
        />
        <HistorySettings
          {...common}
          limits={limits}
          onLimitsSaved={onLimitsSaved}
          dirtyChange={setLimitsDirty}
        />
        <LanguageSettings notify={notify} />
        <CacheSettings active={active} status={status} notify={notify} />
      </div>
    </div>
  );
}
