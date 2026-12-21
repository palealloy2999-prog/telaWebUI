import { SectionTitle, FieldHeading } from './SettingsHeading';
import { tr } from './i18n.mjs';
import { useEffect, useState } from 'react';

import { runtimeChanges } from './settings-changes.mjs';
import { api, request } from './api';
import type { Config, LauncherStatus, Preset } from './types';
const pathExamples = {
  saveDirectory: 'output',
  comfyModels: 'user/tela-data/models',
  telaPath: 'runtime/tela/bin/tela.exe',
};

const json = (v: unknown) => JSON.stringify(v, null, 2);
export type PreviewPreference = {
  enabled: boolean;
  ready: boolean;
  change: (enabled: boolean) => void;
};

export function RuntimeSettings({
  preview,
  modelLocked,
  config,
  presets,
  status,
  onConfigSaved,
  notify,
  dirtyChange,
  working,
  run,
}: {
  dirtyChange: (value: boolean) => void;
  working: boolean;
  run: (task: () => Promise<void>) => Promise<void>;
  notify: (s: string) => void;
  preview: PreviewPreference;
  modelLocked: boolean;
  config: Config;
  presets: Preset[];
  status?: LauncherStatus;
  onConfigSaved: (config: Config) => void;
}) {
  const [draft, setDraft] = useState(config),
    [mapping, setMapping] = useState(json(config.folderSources)),
    [validation, setValidation] = useState('');
  const runtimeDirty = runtimeChanges({ config, draft, mapping });
  useEffect(() => dirtyChange(runtimeDirty), [dirtyChange, runtimeDirty]);
  async function saveRuntime() {
    const saved = await api.saveConfig({ ...draft, folderSources: JSON.parse(mapping) });
    setDraft(saved);
    setMapping(json(saved.folderSources));
    onConfigSaved(saved);

    notify(tr('runtimeSaved'));
  }
  return (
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
              disabled={key === 'comfyModels' && modelLocked}
              readOnly={key === 'telaPath'}
              onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
            />
            <button
              onClick={() =>
                run(async () =>
                  setValidation(
                    json(await request('/launcher/validate-path', 'POST', { path: draft[key] })),
                  ),
                )
              }
            >
              {tr('check')}
            </button>
          </div>
        </div>
      ))}
      {modelLocked && <p className="hint">{tr('modelLocked')}</p>}
      {validation && <pre>{validation}</pre>}
      <details>
        <FieldHeading as="summary" id="mapping-heading" topic="mapping">
          {tr('mapping')}
        </FieldHeading>
        <p className="hint">{tr('mapHint')}</p>
        <textarea
          disabled={modelLocked}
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
      <div>
        <FieldHeading id="preview-heading" topic="preview">
          {tr('preview')}
        </FieldHeading>
        <label className="check">
          <input
            id="video-preview"
            type="checkbox"
            checked={preview.enabled}
            disabled={!preview.ready}
            onChange={(event) => preview.change(event.target.checked)}
          />
          {tr('videoPreview')}
        </label>
        <p className="hint">{tr('previewHint')}</p>
      </div>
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
  );
}
