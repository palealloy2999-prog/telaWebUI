import { useEffect, useState } from 'react';
import { request } from './api';

interface Configuration {
  roots: string[];
  model: string;
  device: string;
  mode: string;
  timeout: number;
  systemPrompt: string;
}
const url = '/launcher/llm';
export function LlmSettings({
  notify,
  dirtyChange,
  onSaved,
}: {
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
  const dirty =
    !!draft &&
    (JSON.stringify(draft) !== JSON.stringify(saved) || paths !== saved?.roots.join('\n'));
  useEffect(() => {
    dirtyChange(dirty);
  }, [dirty, dirtyChange]);
  useEffect(() => {
    let live = true;
    request<Configuration>(url)
      .then((value) => {
        if (!live) return;
        setSaved(value);
        setDraft(value);
        setPaths(value.roots.join('\n'));
      })
      .catch(() => {
        if (live) setError('LLM設定を取得できません。ランチャーを再起動してください。');
      });
    return () => {
      live = false;
    };
  }, []);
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
      notify('LLM設定を保存しました');
    } catch (e) {
      notify(String(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="panel llm-settings">
      <div className="section-title">
        <h2>LLM設定</h2>
        {dirty && <span className="badge">未保存</span>}
      </div>
      {error && <p className="inline-warning">{error}</p>}
      {draft && (
        <fieldset disabled={saving}>
          <label>
            Model Root
            <textarea
              rows={2}
              spellCheck={false}
              value={paths}
              onChange={(e) => setPaths(e.target.value)}
            />
          </label>
          <div className="toolbar">
            <span className="hint">GGUFフォルダを1行に1つ指定</span>
            <button onClick={() => setScan(scan + 1)}>再検索</button>
          </div>
          <label>
            Model
            <select
              title={draft.model}
              value={draft.model}
              onChange={(e) => setDraft({ ...draft, model: e.target.value })}
            >
              <option value="">未選択</option>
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
          </label>
          <label>
            Processing Mode
            <select
              value={draft.mode}
              onChange={(e) => setDraft({ ...draft, mode: e.target.value })}
            >
              <option value="plamo">PLaMo Translate</option>
              <option value="chat">Chat Completion</option>
            </select>
          </label>
          <div className="two-col">
            <label>
              Device
              <select
                value={draft.device}
                onChange={(e) => setDraft({ ...draft, device: e.target.value })}
              >
                <option>CPU</option>
                <option>CUDA</option>
              </select>
            </label>
            <label>
              Timeout (s)
              <input
                type="number"
                min={0}
                max={86400}
                step={1}
                value={draft.timeout}
                onChange={(e) => setDraft({ ...draft, timeout: Number(e.target.value) })}
              />
            </label>
          </div>
          <p className="hint">実行後のモデル保持時間。0で即解放します。</p>
          <label>
            System Prompt
            <textarea
              rows={6}
              value={draft.systemPrompt}
              disabled={draft.mode === 'plamo'}
              onChange={(e) => setDraft({ ...draft, systemPrompt: e.target.value })}
            />
          </label>
          <button className="primary" disabled={!dirty} onClick={() => void save()}>
            保存
          </button>
        </fieldset>
      )}
    </section>
  );
}
