import videoTemplate from '../../defaults/presets/ref2va-int8.json';
import imageTemplate from '../../defaults/presets/minimax-h3-image-int8.json';
import { SectionTitle, FieldHeading } from './SettingsHeading';
import { Help } from './Help';
import { tr } from './i18n.mjs';
import { useEffect, useEffectEvent, useState } from 'react';
import { PresetPicker } from './PresetPicker';

import { matchingPreset, newPreset, newPresetDraft, presetDisplayName } from './presets.mjs';
import { presetChanges } from './settings-changes.mjs';
import { api } from './api';
import { formDefaults, schedule } from './generation.mjs';
import samplers from './generated/samplers.json';
import type { Config, LauncherStatus, ModelFile, Preset } from './types';
const json = (v: unknown) => JSON.stringify(v, null, 2);
function emptyPreset(image: boolean): Preset {
  return {
    ...structuredClone(image ? imageTemplate : videoTemplate),
    name: '',
    label: '',
  } as Preset;
}
export function PresetSettings({
  config,
  presets,
  status,
  onPresetsChange,
  onPresetSaved,
  importedPreset,
  notify,
  working,
  run,
  dirtyChange,
}: {
  dirtyChange: (value: boolean) => void;
  working: boolean;
  run: (task: () => Promise<void>) => Promise<void>;
  notify: (s: string) => void;
  config: Config;
  presets: Preset[];
  status?: LauncherStatus;
  onPresetsChange: (p: Preset[]) => void;
  onPresetSaved: (p: Preset) => void;
  importedPreset?: Preset;
}) {
  const [preset, setPreset] = useState<Preset>(
    presets.find((p) => p.name === config.defaultPreset) || presets[0] || emptyPreset(false),
  );
  const [extra, setExtra] = useState(json(preset.extraFlags)),
    [defaults, setDefaults] = useState(json(preset.defaults));
  const [files, setFiles] = useState<Record<string, ModelFile[]>>({}),
    [preview, setPreview] = useState('');
  const [presetQuery, setPresetQuery] = useState(presetDisplayName(preset));
  const [duplicating, setDuplicating] = useState(false);
  const [editRequest, setEditRequest] = useState(0);
  const image = preset.type === 'image';
  const choices = presets.filter((p) => (p.type === 'image') === image);
  const base = preset.name ? presets.find((p) => p.name === preset.name) : emptyPreset(image);
  const matched = matchingPreset(choices, presetQuery) as Preset | undefined;
  const selected = matched?.name === preset.name ? matched : undefined;
  const canCreate = !!presetQuery.trim() && !matched && !working;
  const canSave = !!selected || canCreate;
  const presetDirty = presetChanges({ base, preset, presetQuery, extra, defaults });
  useEffect(() => dirtyChange(presetDirty), [dirtyChange, presetDirty]);
  useEffect(() => setPreview(''), [config]);
  useEffect(() => {
    let live = true;
    Promise.all(
      ['diffusion_models', 'loras', 'text_encoders', 'vae', 'plato_keys'].map(
        async (dir) => [dir, await api.files(dir)] as const,
      ),
    )
      .then((rows) => {
        if (live) setFiles(Object.fromEntries(rows));
      })
      .catch((e) => notify(e.message));
    return () => {
      live = false;
    };
  }, [config, notify]);
  function select(p: Preset) {
    setPresetQuery(presetDisplayName(p));
    setDuplicating(false);
    setPreset(structuredClone(p));
    setExtra(json(p.extraFlags));
    setDefaults(json(p.defaults));
    setPreview('');
  }
  function canDiscard() {
    const changed = presetChanges({
      base,
      preset,
      presetQuery: base ? presetDisplayName(base) : presetQuery,
      extra,
      defaults,
    });
    return (
      !(changed || duplicating || (!preset.name && presetDirty)) || confirm(tr('discardPreset'))
    );
  }
  function choose(next: Preset) {
    if (next.name === preset.name && next.type === preset.type && presetDirty) return;
    if (!canDiscard()) {
      setPresetQuery(presetDisplayName(preset));
      return;
    }
    select(next);
  }
  function changePresetQuery(value: string) {
    setPresetQuery(value);
    const existing = matchingPreset(choices, value) as Preset | undefined;
    if (existing && existing.name !== preset.name) choose(existing);
  }
  // Only an Edit request should trigger selection. Read the current dirty state at that time.
  const selectImported = useEffectEvent(choose);
  useEffect(() => {
    if (importedPreset) selectImported(importedPreset);
  }, [importedPreset]);
  function parsed() {
    const parsedDefaults = parseDefaults();
    const values = { ...parsedDefaults, ...formDefaults(parsedDefaults) };
    if (
      !Number.isInteger(values.steps) ||
      values.steps < 1 ||
      !Number.isFinite(values.cfg) ||
      values.cfg < 0 ||
      !samplers.includes(values.sampler)
    )
      throw new Error(tr('invalidDefaults'));
    if (image && parsedDefaults.steps == null) delete values.steps;
    const next = { ...preset, extraFlags: JSON.parse(extra), defaults: values };
    const { error } = schedule({}, next);
    if (error) throw new Error(error);
    return next;
  }
  function parseDefaults() {
    const value = JSON.parse(defaults);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error(tr('objectRequired'));
    return value;
  }
  let defaultValues = formDefaults();
  let defaultSchedule = schedule({});
  try {
    defaultValues = formDefaults(parseDefaults());
    if (image && parseDefaults().steps == null) defaultValues.steps = '';
    defaultSchedule = schedule({}, { defaults: parseDefaults(), extraFlags: JSON.parse(extra) });
  } catch {
    /* Keep invalid JSON editable. */
  }
  function changeDefault(key: string, value: number | string | undefined) {
    try {
      setDefaults(json({ ...parseDefaults(), [key]: value }));
    } catch (e) {
      notify((e as Error).message);
    }
  }
  async function savePreset() {
    if (!canSave) throw new Error(tr('presetRequired'));
    const p = selected ? parsed() : (newPreset(parsed(), presetQuery) as Preset);
    const saved = await api.savePreset(p);
    onPresetSaved(saved);
    select(saved);
    notify(selected ? tr('presetSaved') : duplicating ? tr('duplicated') : tr('created'));
  }
  const options = (dir: string, value: string, blank = tr('default')) => (
    <>
      <option value="">{blank}</option>
      {value && !files[dir]?.some((f) => f.name === value) && (
        <option value={value}>
          {value}
          {tr('notFound')}
        </option>
      )}
      {files[dir]?.map((f) => (
        <option key={f.path} value={f.name}>
          {f.relative} · {(f.bytes / 1e9).toFixed(2)} GB
        </option>
      ))}
    </>
  );
  const quantField = (key: 'dit' | 'text' | 'vae-video-dec') => (
    <label className="quant-inline">
      Quant
      <Help topic="quant" />
      <select
        aria-label={`quant · ${key}`}
        value={preset.quant[key] || 'auto'}
        onChange={(event) =>
          setPreset({ ...preset, quant: { ...preset.quant, [key]: event.target.value } })
        }
      >
        {(key === 'vae-video-dec'
          ? ['auto', 'int8', 'int8:bf16', 'int4']
          : key === 'dit'
            ? ['auto', 'int8', 'w4a4', 'w4a8', 'nvfp4', 'nvfp4a8', 'bf16']
            : ['auto', 'int8', 'int4', 'w4a8', 'nvfp4', 'nvfp4a8', 'bf16']
        ).map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <section className="panel">
      <SectionTitle title={tr('presets')}>
        <span>
          {presetDirty && <span className="badge">{tr('unsaved')}</span>}
          <Help topic="presets" />
        </span>
      </SectionTitle>
      {!choices.length && (
        <div className="toolbar">
          <span>{tr('noPresetHint')}</span>
          <button
            disabled={working}
            onClick={() =>
              run(async () => {
                if (!canDiscard()) return;
                const restored = await api.restorePresets();
                onPresetsChange(restored);
                const first = restored.find((p) => (p.type === 'image') === image);
                if (first) select(first);
                else throw Error(tr('presetRequired'));
              })
            }
          >
            {tr('restoreBundled')}
          </button>
        </div>
      )}
      <nav className="prompt-tabs">
        {[false, true].map((isImage) => {
          const first = presets.find((p) => (p.type === 'image') === isImage);
          return (
            <button
              key={String(isImage)}
              className={isImage === image ? 'selected' : ''}
              disabled={working}
              onClick={() => {
                if (image !== isImage) choose(first ?? emptyPreset(isImage));
              }}
            >
              {tr(isImage ? 'imageTab' : 'generate')}
            </button>
          );
        })}
      </nav>
      <div className="toolbar">
        <PresetPicker
          value={presetQuery}
          presets={choices}
          disabled={working}
          editRequest={editRequest}
          onChange={changePresetQuery}
          onSelect={choose}
          onNew={() => {
            if (!canDiscard()) return;
            setPreset(newPresetDraft(preset));
            setPresetQuery('');
            setDuplicating(false);
            setEditRequest((value) => value + 1);
          }}
          onCreate={() => {
            if (canCreate) void run(savePreset);
          }}
        />
        <button
          disabled={!selected || working}
          onClick={() => {
            setDuplicating(true);
            setPresetQuery(tr('copyName', presetDisplayName(preset)));
            setEditRequest((value) => value + 1);
          }}
        >
          {tr('duplicate')}
        </button>
        <button
          disabled={!selected || working || choices.length < 2}
          onClick={() =>
            run(async () => {
              if (!confirm(tr('deleteConfirm', presetDisplayName(preset)))) return;
              await api.deletePreset(preset.name);
              const next = choices.find((p) => p.name !== preset.name);
              if (next) select(next);
              onPresetsChange(await api.presets());
            })
          }
        >
          {tr('remove')}
        </button>
      </div>
      <div className="model-setting">
        <FieldHeading id="checkpoint-heading" topic="checkpoint">
          Checkpoint
        </FieldHeading>
        <div className="model-input-row">
          <select
            aria-labelledby="checkpoint-heading"
            value={preset.checkpoint}
            onChange={(e) => setPreset({ ...preset, checkpoint: e.target.value })}
          >
            {options('diffusion_models', preset.checkpoint, tr('selectOne'))}
          </select>
          {quantField('dit')}
        </div>
      </div>
      <div className="model-setting">
        <FieldHeading id="text-encoder-heading" topic="textEncoder">
          Text Encoder
        </FieldHeading>
        <div className="model-input-row">
          <select
            aria-labelledby="text-encoder-heading"
            value={preset.textEncoder}
            onChange={(event) => setPreset({ ...preset, textEncoder: event.target.value })}
          >
            {options('text_encoders', preset.textEncoder)}
          </select>
          {quantField('text')}
        </div>
      </div>
      {image ? (
        <>
          <div className="model-setting">
            <FieldHeading id="image-vae" topic="imageVae">
              Image VAE
            </FieldHeading>
            <select
              aria-labelledby="image-vae"
              value={preset.imageVae || ''}
              onChange={(e) => setPreset({ ...preset, imageVae: e.target.value })}
            >
              {options('vae', preset.imageVae || '', 'auto')}
            </select>
          </div>
          <div className="model-setting">
            <FieldHeading id="picture-vae" topic="pictureVae">
              Reference VAE
            </FieldHeading>
            <select
              aria-labelledby="picture-vae"
              value={preset.videoVae || ''}
              onChange={(e) => setPreset({ ...preset, videoVae: e.target.value })}
            >
              {options('vae', preset.videoVae || '', tr('telaDefault'))}
            </select>
          </div>
        </>
      ) : (
        <>
          <div className="model-setting">
            <FieldHeading id="video-vae-heading" topic="videoVae">
              Video VAE
            </FieldHeading>
            <div className="model-input-row">
              <select
                aria-labelledby="video-vae-heading"
                value={preset.videoVae || ''}
                onChange={(event) => setPreset({ ...preset, videoVae: event.target.value })}
              >
                {options('vae', preset.videoVae || '', tr('telaDefault'))}
              </select>
              {quantField('vae-video-dec')}
            </div>
          </div>
          <div className="model-setting">
            <FieldHeading id="audio-vae-heading" topic="audioVae">
              Audio VAE
            </FieldHeading>
            <select
              aria-labelledby="audio-vae-heading"
              value={preset.audioVae || ''}
              onChange={(event) => setPreset({ ...preset, audioVae: event.target.value })}
            >
              {options('vae', preset.audioVae || '', tr('telaDefault'))}
            </select>
          </div>
        </>
      )}
      <FieldHeading topic="lora">LoRA</FieldHeading>
      {preset.loras.map((l, i) => (
        <div className="lora-row" key={i}>
          <select
            aria-label={`LoRA ${i + 1}`}
            value={l.file}
            onChange={(e) =>
              setPreset({
                ...preset,
                loras: preset.loras.map((v, n) => (n === i ? { ...v, file: e.target.value } : v)),
              })
            }
          >
            {options('loras', l.file, tr('select'))}
          </select>
          <input
            aria-label={tr('strength')}
            type="number"
            step="0.05"
            value={l.strength}
            onChange={(e) =>
              setPreset({
                ...preset,
                loras: preset.loras.map((v, n) =>
                  n === i ? { ...v, strength: Number(e.target.value) } : v,
                ),
              })
            }
          />
          <select
            aria-label="LoRA mode"
            value={l.mode || ''}
            onChange={(e) =>
              setPreset({
                ...preset,
                loras: preset.loras.map((v, n) => (n === i ? { ...v, mode: e.target.value } : v)),
              })
            }
          >
            <option value="">{tr('automatic')}</option>
            <option>fold</option>
            <option>branch</option>
          </select>
          <button
            disabled={i === 0}
            onClick={() => {
              const loras = [...preset.loras];
              [loras[i - 1], loras[i]] = [loras[i], loras[i - 1]];
              setPreset({ ...preset, loras });
            }}
          >
            ↑
          </button>
          <button
            onClick={() => setPreset({ ...preset, loras: preset.loras.filter((_, n) => n !== i) })}
          >
            ×
          </button>
        </div>
      ))}
      <button
        onClick={() =>
          setPreset({
            ...preset,
            loras: [...preset.loras, { file: '', strength: 1, mode: '' }],
          })
        }
      >
        {tr('addLora')}
      </button>
      <div className="model-setting">
        <FieldHeading id="plato-key-heading" topic="plato">
          Plato Key
        </FieldHeading>
        <select
          aria-labelledby="plato-key-heading"
          value={preset.platoKey}
          onChange={(e) => setPreset({ ...preset, platoKey: e.target.value })}
        >
          {options('plato_keys', preset.platoKey)}
        </select>
      </div>
      <div>
        <FieldHeading id="spark-heading" topic="spark">
          Spark
        </FieldHeading>
        <select
          aria-labelledby="spark-heading"
          value={preset.spark ? 'on' : 'off'}
          onChange={(e) => setPreset({ ...preset, spark: e.target.value === 'on' })}
        >
          <option value="on">{tr('enabled')}</option>
          <option value="off">{tr('disabled')}</option>
        </select>
      </div>
      <fieldset className="form-defaults">
        <FieldHeading as="legend" topic="defaults">
          Generation Defaults
        </FieldHeading>
        <div className="two-col">
          <div>
            <FieldHeading id="default-steps-heading" topic="steps">
              STEPS
            </FieldHeading>
            <input
              aria-labelledby="default-steps-heading"
              type="number"
              min="1"
              step="1"
              placeholder={image ? 'Auto' : undefined}
              disabled={!!defaultSchedule.knots}
              value={defaultSchedule.knots ? (defaultSchedule.steps ?? '') : defaultValues.steps}
              onChange={(e) =>
                changeDefault('steps', e.target.value === '' ? undefined : Number(e.target.value))
              }
            />
          </div>
          <div>
            <FieldHeading id="default-cfg-heading" topic="cfg">
              CFG
            </FieldHeading>
            <input
              aria-labelledby="default-cfg-heading"
              type="number"
              min="0"
              step="1"
              value={defaultValues.cfg}
              onChange={(e) =>
                changeDefault('cfg', e.target.value === '' ? undefined : Number(e.target.value))
              }
            />
          </div>
        </div>
        <div>
          <FieldHeading id="default-sampler-heading" topic="sampler">
            Sampler
          </FieldHeading>
          <select
            aria-labelledby="default-sampler-heading"
            value={defaultValues.sampler}
            onChange={(e) => changeDefault('sampler', e.target.value)}
          >
            {samplers.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>
        {defaultSchedule.knots && (
          <p className={defaultSchedule.error ? 'inline-warning' : 'hint'}>
            {defaultSchedule.error || 'knots · ' + defaultSchedule.knots}
          </p>
        )}
        <p className="hint">{tr('defaultsHint')}</p>
      </fieldset>
      <details>
        <FieldHeading as="summary" topic="flags">
          Extra Flags / Form Defaults
        </FieldHeading>
        <p className="hint">{tr('flagsHint')}</p>
        <textarea
          aria-label="extraFlags"
          rows={4}
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
        />
        <div>
          <FieldHeading id="form-defaults-heading" topic="form">
            Form Defaults (JSON)
          </FieldHeading>
          <textarea
            aria-labelledby="form-defaults-heading"
            rows={5}
            value={defaults}
            onChange={(e) => setDefaults(e.target.value)}
          />
        </div>
      </details>
      <div className="toolbar">
        <button
          disabled={working}
          onClick={() =>
            run(async () => {
              const cmd = await api.preview(parsed());
              setPreview(
                Object.entries(cmd.env)
                  .map(([k, v]) => `$env:${k}='${v.replaceAll("'", "''")}'`)
                  .join('\n') +
                  '\n& ' +
                  [cmd.executable, ...cmd.argv]
                    .map((v) => `'${v.replaceAll("'", "''")}'`)
                    .join(' '),
              );
            })
          }
        >
          {tr('previewCommand')}
        </button>
        {preview && (
          <button
            onClick={() =>
              run(async () => {
                await navigator.clipboard.writeText(preview);
                notify(tr('copied'));
              })
            }
          >
            {tr('copy')}
          </button>
        )}
      </div>
      {preview && <pre>{preview}</pre>}
      <div className="toolbar actions">
        <button
          className="primary"
          disabled={!presetDirty || !canSave || working || status?.busy}
          onClick={() => void run(savePreset)}
        >
          {tr('save')}
        </button>
      </div>
    </section>
  );
}
