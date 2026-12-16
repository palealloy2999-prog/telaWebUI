import { tr } from './i18n.mjs';
import { Help } from './Help';
import type { GenerateParams, Preset } from './types';
import { defaultsFor } from '../../shared/workspace.mjs';
import samplers from './generated/samplers.json';
import {
  seedWarning,
  resolutionFor,
  aspectRatios,
  megapixelChoices,
  imageMegapixelChoices,
  formDefaults,
  schedule,
} from './generation.mjs';

export type FieldProps = {
  image: boolean;
  params: GenerateParams;
  patch: (values: Partial<GenerateParams>) => void;
};

export function ResolutionFields({ image, params, patch }: FieldProps) {
  const mpxChoices = image ? imageMegapixelChoices : megapixelChoices;
  return (
    <>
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
    </>
  );
}

export function SamplingFields({
  image,
  params,
  patch,
  generationPreset,
}: FieldProps & { generationPreset: Preset | undefined }) {
  const configuredDefaults = formDefaults(generationPreset?.defaults),
    effectiveSchedule = schedule(params, generationPreset);
  return (
    <>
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
    </>
  );
}
