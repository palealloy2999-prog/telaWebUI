import { SectionTitle, FieldHeading } from './SettingsHeading';
import { Help } from './Help';
import { tr } from './i18n.mjs';
import { useEffect, useState } from 'react';
import { PresetPicker } from './PresetPicker';
import { LlmSettings } from './LlmSettings';
import { LanguageSettings } from './LanguageSettings';
import { CacheSettings } from './CacheSettings';
import { UpscaleSettings } from './Upscale';
import type { HistoryLimits, UpscaleCatalog } from './types';
import type { promptContext } from './request.mjs';
import './settings.css';
import { matchingPreset, newPreset, newPresetDraft, presetDisplayName } from './presets.mjs';
import { settingsChanges } from './settings-changes.mjs';
import { api, request } from './api';
import { formDefaults, schedule } from './generation.mjs';
import samplers from './generated/samplers.json';
import type { Config, LauncherStatus, ModelFile, Preset } from './types';

const pathExamples = {
  saveDirectory: 'output',
  comfyModels: 'user/tela-data/models',
  telaPath: 'runtime/tela/bin/tela.exe',
};

const json = (v: unknown) => JSON.stringify(v, null, 2);
export function Settings({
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
  const [draft, setDraft] = useState(config),
    [preset, setPreset] = useState<Preset>(
      presets.find((p) => p.name === config.defaultPreset) || presets[0],
    );
  const [extra, setExtra] = useState(json(preset.extraFlags)),
    [defaults, setDefaults] = useState(json(preset.defaults)),
    [mapping, setMapping] = useState(json(config.folderSources));
  const [files, setFiles] = useState<Record<string, ModelFile[]>>({}),
    [preview, setPreview] = useState(''),
    [validation, setValidation] = useState('');
  const [working, setWorking] = useState(false);
  const [llmDirty, setLlmDirty] = useState(false);
  const [presetQuery, setPresetQuery] = useState(presetDisplayName(preset));
  const [duplicating, setDuplicating] = useState(false);
  const [editRequest, setEditRequest] = useState(0);
  const image = preset.type === 'image';
  const choices = presets.filter((p) => (p.type === 'image') === image);
  const base = presets.find((p) => p.name === preset.name);
  const matched = matchingPreset(choices, presetQuery) as Preset | undefined;
  const selected = matched?.name === preset.name ? matched : undefined;
  const canCreate = !!presetQuery.trim() && !matched && !working;
  const canSave = !!selected || canCreate;
  const { runtimeDirty, presetDirty } = settingsChanges({
    config,
    draft,
    mapping,
    base,
    preset,
    presetQuery,
    extra,
    defaults,
  });
  const [upscaleDirty, setUpscaleDirty] = useState(false);
  const [counts, setCounts] = useState({
    video: String(limits.video),
    image: String(limits.image),
  });
  useEffect(
    () => setCounts({ video: String(limits.video), image: String(limits.image) }),
    [limits],
  );
  const limitsDirty =
    counts.video !== String(limits.video) || counts.image !== String(limits.image);
  const dirty = runtimeDirty || presetDirty || llmDirty || upscaleDirty || limitsDirty;
  async function saveLimits() {
    if (
      !Object.values(counts).every(
        (value) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)),
      )
    )
      throw new Error(tr('historyLimitError'));
    const next = await request<HistoryLimits>('/launcher/history-limits', 'PUT', {
      video: Number(counts.video),
      image: Number(counts.image),
    });
    onLimitsSaved(next);
    notify(tr('saved'));
  }
  useEffect(() => {
    dirtyChange(dirty);
  }, [dirty, dirtyChange]);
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
  function select(p: Preset) {
    setPresetQuery(presetDisplayName(p));
    setDuplicating(false);
    setPreset(structuredClone(p));
    setExtra(json(p.extraFlags));
    setDefaults(json(p.defaults));
    setPreview('');
  }
  function changePresetQuery(value: string) {
    setPresetQuery(value);
    const existing = matchingPreset(choices, value) as Preset | undefined;
    if (existing && existing.name !== preset.name) select(existing);
  }
  useEffect(() => {
    if (importedPreset) select(importedPreset);
  }, [importedPreset]);
  function parsed() {
    const values = { ...parseDefaults(), ...formDefaults(parseDefaults()) };
    if (
      !Number.isInteger(values.steps) ||
      values.steps < 1 ||
      !Number.isFinite(values.cfg) ||
      values.cfg < 0 ||
      !samplers.includes(values.sampler)
    )
      throw new Error(tr('invalidDefaults'));
    if (image && parseDefaults().steps == null) delete values.steps;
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
  async function saveRuntime() {
    const saved = await api.saveConfig({ ...draft, folderSources: JSON.parse(mapping) });
    setDraft(saved);
    setMapping(json(saved.folderSources));
    onConfigSaved(saved);
    setPreview('');
    notify(tr('runtimeSaved'));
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
    <div className="settings-grid">
      <div className="runtime-settings">
        <section className="panel">
          <SectionTitle title={tr('runtime')}>
            {runtimeDirty && <span className="badge">{tr('unsaved')}</span>}
          </SectionTitle>
          <div>
            <FieldHeading id="output-directory-heading" topic="output">
              {tr('output')}
            </FieldHeading>
            <input
              aria-labelledby="output-directory-heading"
              value={draft.saveDirectory || ''}
              placeholder={pathExamples.saveDirectory}
              onChange={(e) => setDraft({ ...draft, saveDirectory: e.target.value })}
            />
          </div>
          <div>
            <FieldHeading id="image-output" topic="imageOutput">
              {tr('imageOutput')}
            </FieldHeading>
            <input
              aria-labelledby="image-output"
              value={draft.imageSaveDirectory || ''}
              placeholder="user/images"
              onChange={(e) => setDraft({ ...draft, imageSaveDirectory: e.target.value })}
            />
          </div>
          {(['comfyModels', 'telaPath'] as const).map((key) => (
            <div key={key}>
              <FieldHeading id={key + '-heading'} topic={key}>
                {
                  {
                    comfyModels: tr('models'),
                    telaPath: tr('exe'),
                  }[key]
                }
              </FieldHeading>
              <div className="input-row">
                <input
                  aria-labelledby={key + '-heading'}
                  placeholder={pathExamples[key]}
                  value={draft[key]}
                  readOnly={key === 'telaPath'}
                  onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                />
                <button
                  onClick={() =>
                    run(async () =>
                      setValidation(
                        json(
                          await request('/launcher/validate-path', 'POST', { path: draft[key] }),
                        ),
                      ),
                    )
                  }
                >
                  {tr('check')}
                </button>
              </div>
            </div>
          ))}
          {validation && <pre>{validation}</pre>}
          <details>
            <FieldHeading as="summary" id="mapping-heading" topic="mapping">
              {tr('mapping')}
            </FieldHeading>
            <p className="hint">{tr('mapHint')}</p>
            <textarea
              aria-labelledby="mapping-heading"
              rows={10}
              value={mapping}
              onChange={(e) => setMapping(e.target.value)}
            />
          </details>
          <div className="two-col">
            {(['webPort', 'telaPort', 'readyTimeoutMs'] as const).map((key) => (
              <div key={key}>
                <FieldHeading id={key + '-heading'} topic={key}>
                  {
                    {
                      webPort: tr('webPort'),
                      telaPort: tr('telaPort'),
                      readyTimeoutMs: tr('timeout'),
                    }[key]
                  }
                </FieldHeading>
                <input
                  type="number"
                  aria-labelledby={key + '-heading'}
                  value={draft[key]}
                  onChange={(e) => setDraft({ ...draft, [key]: Number(e.target.value) })}
                />
              </div>
            ))}
            <div>
              <FieldHeading id="default-preset-heading" topic="defaultPreset">
                {tr('defaultPreset')}
              </FieldHeading>
              <select
                aria-labelledby="default-preset-heading"
                value={draft.defaultPreset}
                onChange={(e) => setDraft({ ...draft, defaultPreset: e.target.value })}
              >
                {presets
                  .filter((p) => p.type !== 'image')
                  .map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.label}
                    </option>
                  ))}
              </select>
            </div>
          </div>
          <p className="hint">{tr('portHint')}</p>
          <div className="toolbar actions">
            <button
              className="primary"
              disabled={!runtimeDirty || working || status?.busy}
              onClick={() => void run(saveRuntime)}
            >
              {tr('save')}
            </button>
          </div>
        </section>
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
        <section className="panel">
          <SectionTitle title={tr('presets')}>
            <span>
              {presetDirty && <span className="badge">{tr('unsaved')}</span>}
              <Help topic="presets" />
            </span>
          </SectionTitle>
          <nav className="prompt-tabs">
            {[false, true].map((isImage) => {
              const first = presets.find((p) => (p.type === 'image') === isImage);
              return (
                <button
                  key={String(isImage)}
                  className={isImage === image ? 'selected' : ''}
                  disabled={!first || working}
                  onClick={() => {
                    if (first && image !== isImage) select(first);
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
              onSelect={select}
              onNew={() => {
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
                    loras: preset.loras.map((v, n) =>
                      n === i ? { ...v, file: e.target.value } : v,
                    ),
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
                    loras: preset.loras.map((v, n) =>
                      n === i ? { ...v, mode: e.target.value } : v,
                    ),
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
                onClick={() =>
                  setPreset({ ...preset, loras: preset.loras.filter((_, n) => n !== i) })
                }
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
                  value={
                    defaultSchedule.knots ? (defaultSchedule.steps ?? '') : defaultValues.steps
                  }
                  onChange={(e) =>
                    changeDefault(
                      'steps',
                      e.target.value === '' ? undefined : Number(e.target.value),
                    )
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
        <section className="panel history-settings">
          <SectionTitle title={tr('historySettings')}>
            {limitsDirty && <span className="badge">{tr('unsaved')}</span>}
          </SectionTitle>
          <div className="two-col">
            {(['video', 'image'] as const).map((kind) => (
              <div key={kind}>
                <h3>
                  <label htmlFor={'history-' + kind}>
                    {kind === 'image' ? tr('imageHistoryLimit') : tr('videoHistoryLimit')}
                  </label>
                </h3>
                <input
                  id={'history-' + kind}
                  type="number"
                  min={0}
                  step={1}
                  value={counts[kind]}
                  disabled={working}
                  onChange={(e) => setCounts({ ...counts, [kind]: e.target.value })}
                />
              </div>
            ))}
          </div>
          <p className="hint">{tr('historyLimitHint')}</p>
          <div className="toolbar actions">
            <button
              className="primary"
              disabled={!limitsDirty || working}
              onClick={() => void run(saveLimits)}
            >
              {tr('save')}
            </button>
          </div>
        </section>
        <LanguageSettings notify={notify} />
        <CacheSettings active={active} status={status} notify={notify} />
      </div>
    </div>
  );
}
