import { useEffect, useState } from 'react';
import { request } from './api';
import type { GenerateParams, UpscaleCatalog, UpscaleSelection } from './types';
import { upscaleDefaults, upscaleScales, upscaleSize } from '../../shared/upscale.mjs';
import { tr } from './i18n.mjs';
import { Help } from './Help';
import { FieldHeading, SectionTitle } from './SettingsHeading';

export const upscaleEndpoint = '/launcher/upscale';
export function UpscaleSettings({
  catalog,
  onSaved,
  dirtyChange,
  notify,
}: {
  catalog?: UpscaleCatalog;
  onSaved: (data: UpscaleCatalog) => void;
  dirtyChange: (v: boolean) => void;
  notify: (text: string) => void;
}) {
  const folders = catalog?.folders ?? upscaleDefaults;
  const [draft, setDraft] = useState(folders);
  const [saving, setSaving] = useState(false);
  const dirty = draft.models !== folders.models || draft.vaes !== folders.vaes;
  useEffect(() => setDraft(folders), [folders]);
  useEffect(() => dirtyChange(dirty), [dirty, dirtyChange]);
  async function save() {
    setSaving(true);
    try {
      const result = await request<UpscaleCatalog>(upscaleEndpoint, 'PUT', draft);
      onSaved(result);
      notify(tr('upSaved', result.choices.length));
    } catch (error) {
      notify((error as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="panel">
      <SectionTitle title={tr('upTitle')}>
        {dirty && <span className="badge">{tr('unsaved')}</span>}
      </SectionTitle>
      {(['models', 'vaes'] as const).map((key) => {
        const topic = key === 'models' ? 'upModels' : 'upVaes';
        return (
          <div key={key}>
            <FieldHeading topic={topic} id={topic}>
              {tr(topic)}
            </FieldHeading>
            <input
              aria-labelledby={topic}
              disabled={saving}
              placeholder={upscaleDefaults[key]}
              value={draft[key]}
              onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
            />
          </div>
        );
      })}
      <div className="toolbar actions">
        <button className="primary" disabled={saving || !dirty} onClick={() => void save()}>
          {tr('save')}
        </button>
      </div>
    </section>
  );
}

export function upscaleProblem(value: UpscaleSelection, catalog?: UpscaleCatalog) {
  const model = catalog?.choices.find((c) => c.name === value.model);
  if (!model) return tr('upMissing');
  if (!model.decoders.includes(value.vae)) return tr('upDecoderMissing');
  if (model.fixed && model.fixed !== value.scale) return tr('upScaleMismatch');
  return '';
}

export function UpscaleControls({
  params,
  catalog,
  change,
}: {
  params: GenerateParams;
  catalog?: UpscaleCatalog;
  change: (v?: UpscaleSelection) => void;
}) {
  const value = params.upscale;
  const choices = catalog?.choices ?? [];
  const current = choices.find((c) => c.name === value?.model);
  const problem = value ? upscaleProblem(value, catalog) : '';
  function select(name: string) {
    if (!name) return change();
    const item = choices.find((c) => c.name === name);
    change({ model: name, scale: item?.fixed || 2, vae: item?.decoders[0] || '' });
  }
  const raw = params.advanced.upscaler?.trim();
  const legacy = !value && raw && !/^(off|none)$/i.test(raw) ? raw : '';
  return (
    <>
      <div className="upscale-fields">
        <label>
          <Help topic="upscaler">Upscale</Help>
          <select
            aria-label={tr('upModel')}
            title={value?.model || legacy || tr('none')}
            value={value?.model || (legacy ? 'legacy' : '')}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">{tr('none')}</option>
            {legacy && (
              <option value="legacy" disabled>
                {legacy}
              </option>
            )}
            {value && !current && (
              <option value={value.model} disabled>
                {value.model || tr('upModel')}
              </option>
            )}
            {choices.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <select
          aria-label={tr('upScale')}
          disabled={!value || !!current?.fixed}
          value={value ? current?.fixed || value.scale : 1}
          onChange={(e) => value && change({ ...value, scale: Number(e.target.value) })}
        >
          {!value ? (
            <option value={1}>{legacy ? '—' : '×1'}</option>
          ) : (
            upscaleScales.map((n) => (
              <option value={n} key={n}>
                ×{n}
              </option>
            ))
          )}
        </select>
      </div>
      {value && (
        <>
          {current && (current.decoders.length > 1 || !current.decoders.includes(value.vae)) && (
            <select
              aria-label={tr('upVaes')}
              title={value.vae}
              value={value.vae}
              onChange={(e) => change({ ...value, vae: e.target.value })}
            >
              {!current.decoders.includes(value.vae) && (
                <option disabled value={value.vae}>
                  {value.vae || tr('upVaes')}
                </option>
              )}
              {current.decoders.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          )}
          {problem ? (
            <span className="hint">{problem}</span>
          ) : (
            <output className="hint resolution-output">
              {upscaleSize(params.size, value.scale)} px
            </output>
          )}
        </>
      )}
    </>
  );
}
