import { SectionTitle, FieldHeading } from './SettingsHeading';
import { tr } from './i18n.mjs';
import { useEffect, useState } from 'react';
import { request } from './api';
import type { promptContext } from './request.mjs';

interface Configuration {
  roots: string[];
  model: string;
  device: string;
  mode: string;
  timeout: number;
  contextSize: number;
  systemPrompt: string;
  imageSystemPrompt?: string;
  promptSource: 'auto' | 'custom';
}
const url = '/launcher/llm';
export function LlmSettings({
  modelRoot,
  context,
  notify,
  dirtyChange,
  onSaved,
}: {
  modelRoot: string;
  context?: ReturnType<typeof promptContext>;
  notify: (text: string) => void;
  dirtyChange: (dirty: boolean) => void;
  onSaved: (configured: boolean) => void;
}) {
  const [saved, setSaved] = useState<Configuration>();
  const [draft, setDraft] = useState<Configuration>();
  const [paths, setPaths] = useState('');
  const [files, setFiles] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState('');
  const [previewError, setPreviewError] = useState('');
  const auto = draft?.promptSource === 'auto';
  const chat = draft?.mode === 'chat';
  useEffect(() => {
    setPreview('');
    setPreviewError('');
    if (!context || !auto || !chat) return;
    let live = true;
    request<{ prompt: string }>(url + '/preview', 'POST', context)
      .then(({ prompt }) => {
        if (live) setPreview(prompt);
      })
      .catch((e) => {
        if (live) setPreviewError(e.message);
      });
    return () => {
      live = false;
    };
  }, [auto, chat, context]);
  const dirty =
    !!draft &&
    (JSON.stringify(draft) !== JSON.stringify(saved) || paths !== saved?.roots.join('\n'));
  useEffect(() => {
    dirtyChange(dirty);
  }, [dirty, dirtyChange]);
  useEffect(() => {
    let live = true;
    if (dirty) return;
    request<Configuration>(url)
      .then((value) => {
        if (!live) return;
        if (value.promptSource === undefined || value.contextSize === undefined) {
          setError(tr('llmOld'));
          return;
        }
        setSaved(value);
        setDraft(value);
        setPaths(value.roots.join('\n'));
      })
      .catch(() => {
        if (live) setError(tr('llmError'));
      });
    return () => {
      live = false;
    };
  }, [modelRoot, dirty]);
  const [scan, setScan] = useState(0);
  useEffect(() => {
    let live = true;
    if (!paths.trim()) {
      setFiles([]);
      return;
    }
    const timer = setTimeout(() => {
      request<string[]>(url + '/models', 'POST', {
        roots: paths
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      })
        .then((list) => {
          if (live) {
            setFiles(list);
            setError('');
          }
        })
        .catch((e) => {
          if (live) {
            setFiles([]);
            setError(e.message);
          }
        });
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [paths, scan]);
  async function save() {
    setSaving(true);
    try {
      const config = await request<Configuration>(url, 'PUT', {
        ...draft,
        roots: paths
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setSaved(config);
      onSaved(!!config.model);
      setDraft(config);
      setPaths(config.roots.join('\n'));
      notify(tr('llmSaved'));
    } catch (e) {
      notify(String(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="panel llm-settings">
      <SectionTitle title={tr('llm')}>
        {dirty && <span className="badge">{tr('unsaved')}</span>}
      </SectionTitle>
      {error && <p className="inline-warning">{error}</p>}
      {draft && (
        <fieldset disabled={saving}>
          <div>
            <FieldHeading id="llm-root-heading" topic="llmRoot">
              {tr('root')}
            </FieldHeading>
            <textarea
              aria-labelledby="llm-root-heading"
              rows={2}
              spellCheck={false}
              value={paths}
              onChange={(e) => setPaths(e.target.value)}
            />
          </div>
          <div className="toolbar">
            <span className="hint">{tr('gguf')}</span>
            <button onClick={() => setScan(scan + 1)}>{tr('rescan')}</button>
          </div>
          <div>
            <FieldHeading id="llm-model-heading" topic="llmModel">
              {tr('model')}
            </FieldHeading>
            <select
              aria-labelledby="llm-model-heading"
              title={draft.model}
              value={draft.model}
              onChange={(e) => setDraft({ ...draft, model: e.target.value })}
            >
              <option value="">{tr('unselected')}</option>
              {draft.model && !files.includes(draft.model) && (
                <option value={draft.model} disabled>
                  {draft.model}
                </option>
              )}
              {files.map((file) => {
                const name = file.split(/[\\/]/).pop();
                return (
                  <option key={file} value={file} title={file}>
                    {files.filter((f) => f.split(/[\\/]/).pop() === name).length > 1 ? file : name}
                  </option>
                );
              })}
            </select>
          </div>
          <div>
            <FieldHeading id="llm-mode-heading" topic="processing">
              {tr('processing')}
            </FieldHeading>
            <select
              aria-labelledby="llm-mode-heading"
              value={draft.mode}
              onChange={(e) => setDraft({ ...draft, mode: e.target.value })}
            >
              <option value="plamo">PLaMo Translate</option>
              <option value="chat">Prompt Enhancer</option>
            </select>
          </div>
          <div className="two-col">
            <div>
              <FieldHeading id="llm-device-heading" topic="device">
                {tr('device')}
              </FieldHeading>
              <select
                aria-labelledby="llm-device-heading"
                value={draft.device}
                onChange={(e) => setDraft({ ...draft, device: e.target.value })}
              >
                <option>CPU</option>
                <option>CUDA</option>
              </select>
            </div>
            <div>
              <FieldHeading id="llm-timeout-heading" topic="keepAlive">
                {tr('keepAlive')}
              </FieldHeading>
              <input
                aria-labelledby="llm-timeout-heading"
                type="number"
                min={0}
                max={86400}
                step={1}
                value={draft.timeout}
                onChange={(e) => setDraft({ ...draft, timeout: Number(e.target.value) })}
              />
            </div>
          </div>
          <p className="hint">{tr('keepHint')}</p>
          {chat && (
            <div>
              <FieldHeading id="llm-context-heading" topic="context">
                {tr('context')}
              </FieldHeading>
              <select
                aria-labelledby="llm-context-heading"
                value={draft.contextSize}
                onChange={(e) => setDraft({ ...draft, contextSize: Number(e.target.value) })}
              >
                {[16384, 32768, 65536, 131072].map((size) => (
                  <option key={size} value={size}>
                    {size.toLocaleString('en-US')}
                  </option>
                ))}
              </select>
            </div>
          )}
          <fieldset disabled={!chat}>
            <FieldHeading as="legend" id="system-prompt-heading" topic="system">
              {tr('system')}
            </FieldHeading>
            <div className="toolbar">
              {(['auto', 'custom'] as const).map((source) => (
                <label className="check" key={source}>
                  <input
                    type="radio"
                    name="promptSource"
                    checked={draft.promptSource === source}
                    onChange={() => setDraft({ ...draft, promptSource: source })}
                  />
                  {source === 'auto' ? 'Auto' : 'Custom'}
                </label>
              ))}
            </div>
            {auto && chat && context && (
              <p className="hint">LLM/system_prompt/{context.mode}.txt</p>
            )}
            {!auto && <h3>{tr('generate')}</h3>}
            {previewError && <p className="inline-warning">{previewError}</p>}
            <textarea
              aria-labelledby="system-prompt-heading"
              rows={6}
              value={auto ? preview : draft.systemPrompt}
              readOnly={auto}
              onChange={(e) => setDraft({ ...draft, systemPrompt: e.target.value })}
            />
            {!auto && (
              <>
                <h3>{tr('imageTab')}</h3>
                <textarea
                  aria-label={tr('imageTab')}
                  rows={6}
                  value={draft.imageSystemPrompt ?? ''}
                  onChange={(e) => setDraft({ ...draft, imageSystemPrompt: e.target.value })}
                />
              </>
            )}
          </fieldset>
          <div className="toolbar actions">
            <button className="primary" disabled={!dirty} onClick={() => void save()}>
              {tr('save')}
            </button>
          </div>
        </fieldset>
      )}
    </section>
  );
}
