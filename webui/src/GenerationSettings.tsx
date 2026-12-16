import { tr, advancedTopic } from './i18n.mjs';
import { Help } from './Help';
import type { Preset, GenerateParams, UpscaleCatalog, ImportedMetadata } from './types';
import { defaultsFor } from '../../shared/workspace.mjs';
import { ModelSummary } from './ModelSummary';
import { UpscaleControls } from './Upscale';
import { readSettingsMetadata } from './metadata-drop';
import samplers from './generated/samplers.json';
import { advancedKeys, imageKeys, generationModes } from './request.mjs';
import {
  seedWarning,
  resolutionFor,
  framesForSeconds,
  aspectRatios,
  megapixelChoices,
  imageMegapixelChoices,
  formDefaults,
  schedule,
} from './generation.mjs';
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Props = {
  image: boolean;
  params: GenerateParams;
  patch: (values: Partial<GenerateParams>) => void;
  generationPreset: Preset | undefined;
  presets: Preset[];
  loadPreset: (preset: Preset) => void;
  editPreset: (preset: Preset) => void;
  changeAdvanced: (key: string, value: string) => void;
  applyRestore: (value: ImportedMetadata, metadata: boolean) => void;
  notify: (message: string) => void;
  upscaleCatalog: UpscaleCatalog | undefined;
};
export function GenerationSettings({
  image,
  params,
  patch,
  generationPreset,
  presets,
  loadPreset,
  editPreset,
  changeAdvanced,
  applyRestore,
  notify,
  upscaleCatalog,
}: Props) {
  const selectedPreset = generationPreset?.name || '',
    configuredDefaults = formDefaults(generationPreset?.defaults),
    effectiveSchedule = schedule(params, generationPreset),
    mode = params.mode ?? 'Ref2VA',
    mpxChoices = image ? imageMegapixelChoices : megapixelChoices;
  return (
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
              if (metadata) applyRestore(metadata, true);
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
              editPreset(preset);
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
                megapixels = params.megapixels ?? defaultsFor(image).megapixels;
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
                aspectRatio = params.aspectRatio || defaultsFor(image).aspectRatio;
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
          onChange={(e) => patch({ seedMode: e.target.value as GenerateParams['seedMode'] })}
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
                  : (params[key] ?? (image && key === 'steps' ? '' : configuredDefaults[key]))
              }
              onChange={(e) => patch({ [key]: e.target.value ? +e.target.value : undefined })}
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
            key === 'upscaler' ? !!params.advanced.upscaler : key !== 'pins' || mode === 'Ref2VA',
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
  );
}
