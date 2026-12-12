import { useEffect, useState } from 'react';
import { PresetPicker } from './PresetPicker';
import './settings.css';
import { matchingPreset, newPreset, presetDisplayName } from './presets.mjs';
import { api, request } from './api';
import { formDefaults } from './generation.mjs';
import samplers from './generated/samplers.json';
import type { Config, LauncherStatus, ModelFile, Preset } from './types';

const json = (v: unknown) => JSON.stringify(v, null, 2);
const restartHint = <span className="hint">tela再起動が必要</span>;
export function Settings({
  config,
  presets,
  status,
  onRefresh,
  onRestart,
  notify,
  dirtyChange,
  importedPreset,
}: {
  config: Config;
  presets: Preset[];
  status?: LauncherStatus;
  onRefresh: () => Promise<void>;
  onRestart: (p: Preset) => Promise<void>;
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
  const [browse, setBrowse] = useState<{
    field: 'comfyModels' | 'telaPath' | 'saveDirectory';
    path: string;
    parent: string;
    directories: string[];
  } | null>(null);
  const [browsePath, setBrowsePath] = useState('');
  const [presetQuery, setPresetQuery] = useState(presetDisplayName(preset));
  const [duplicating, setDuplicating] = useState(false);
  const [editRequest, setEditRequest] = useState(0);
  const base = presets.find((p) => p.name === preset.name);
  const matched = matchingPreset(presets, presetQuery) as Preset | undefined;
  const selected = matched?.name === preset.name ? matched : undefined;
  const canCreate = !!presetQuery.trim() && !matched && !working;
  const canSave = !!selected || canCreate;
  const dirty =
    json(draft) !== json(config) ||
    json(base) !== json(preset) ||
    extra !== json(preset.extraFlags) ||
    defaults !== json(preset.defaults) ||
    mapping !== json(draft.folderSources);
  const pending =
    !status?.preset ||
    json(status.preset) !== json(base) ||
    json({ ...config, saveDirectory: undefined }) !==
      json({ ...status.activeConfig, saveDirectory: undefined });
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
  async function createPreset() {
    if (!canCreate) return;
    const next = newPreset(parsed(), presetQuery, duplicating) as Preset;
    await api.savePreset(next);
    await onRefresh();
    select(next);
    notify(duplicating ? 'プリセットを複製しました' : 'プリセットを作成しました');
  }
  function changePresetQuery(value: string) {
    setPresetQuery(value);
    const existing = matchingPreset(presets, value) as Preset | undefined;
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
      throw new Error('Steps・CFG・Samplerの既定値を確認してください');
    return { ...preset, extraFlags: JSON.parse(extra), defaults: values };
  }
  function parseDefaults() {
    const value = JSON.parse(defaults);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('defaultsはオブジェクトで指定してください');
    return value;
  }
  let defaultValues = formDefaults();
  try {
    defaultValues = formDefaults(parseDefaults());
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
  async function save() {
    const next = { ...draft, folderSources: JSON.parse(mapping) };
    if (!canSave) throw new Error('プリセット名を入力するか、既存のプリセットを選択してください');
    const p = selected ? parsed() : (newPreset(parsed(), presetQuery, duplicating) as Preset);
    await api.savePreset(p);
    await api.saveConfig(next);
    setDraft(next);
    setPreset(p);
    setPresetQuery(presetDisplayName(p));
    setDuplicating(false);
    setExtra(json(p.extraFlags));
    setDefaults(json(p.defaults));
    setMapping(json(next.folderSources));
    await onRefresh();
    return p;
  }
  async function openBrowse(field: 'comfyModels' | 'telaPath' | 'saveDirectory', target: string) {
    const value = await request<{ path: string; parent: string; directories: string[] }>(
      `/launcher/browse?path=${encodeURIComponent(target)}`,
    );
    setBrowse({ field, ...value });
    setBrowsePath(value.path);
  }
  const options = (dir: string, value: string, blank = '既定') => (
    <>
      <option value="">{blank}</option>
      {value && !files[dir]?.some((f) => f.name === value) && (
        <option value={value}>{value}（未検出）</option>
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
      quant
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
      <section className="panel">
        <div className="section-title">
          <h2>実行環境</h2>
          {dirty && <span className="badge">未保存</span>}
        </div>
        <p className="hint">
          モデル本体は既存のフォルダから参照します。設定変更後は保存してtelaを再起動してください。
        </p>
        <label>
          成果物の保存先（フルパス）
          <div className="input-row">
            <input
              value={draft.saveDirectory || ''}
              placeholder="保存先の絶対パス"
              onChange={(e) => setDraft({ ...draft, saveDirectory: e.target.value })}
            />
            <button
              onClick={() =>
                run(() =>
                  openBrowse(
                    'saveDirectory',
                    draft.saveDirectory || draft.comfyModels.replace(/[\\/][^\\/]+$/, ''),
                  ),
                )
              }
            >
              参照
            </button>
          </div>
        </label>
        <p className="hint">
          「保存」で設定ファイルに記録し、指定先へMP4を直接保存します。保存先の変更だけならtelaの再起動は不要です。空欄の場合はブラウザの保存先を使用します。
        </p>
        {(['comfyModels', 'telaModels', 'telaPath'] as const).map((key) => (
          <label key={key}>
            {
              {
                comfyModels: '既存モデルルート',
                telaModels: 'tela補助データ領域（user配下）',
                telaPath: 'telaバイナリ',
              }[key]
            }
            <div className="input-row">
              <input
                value={draft[key]}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
              />
              {key !== 'telaModels' && (
                <button
                  onClick={() =>
                    run(() =>
                      openBrowse(
                        key,
                        key === 'telaPath'
                          ? draft.telaPath.replace(/[\\/][^\\/]+$/, '')
                          : draft[key],
                      ),
                    )
                  }
                >
                  参照
                </button>
              )}
              <button
                onClick={() =>
                  run(async () =>
                    setValidation(
                      json(await request('/launcher/validate-path', 'POST', { path: draft[key] })),
                    ),
                  )
                }
              >
                確認
              </button>
            </div>
          </label>
        ))}
        {validation && <pre>{validation}</pre>}
        <details>
          <summary>モデルフォルダの対応（Stability Matrix等）</summary>
          <p className="hint">
            ルート配下の相対フォルダ。telaにはuser/model-viewの参照リンクを渡します。LoRA等の選択はサブフォルダも検索します。同名ファイルは曖昧になるため拒否します。
          </p>
          <textarea rows={10} value={mapping} onChange={(e) => setMapping(e.target.value)} />
        </details>
        <div className="two-col">
          {(['webPort', 'telaPort', 'readyTimeoutMs'] as const).map((key) => (
            <label key={key}>
              {key}
              <input
                type="number"
                value={draft[key]}
                onChange={(e) => setDraft({ ...draft, [key]: Number(e.target.value) })}
              />
            </label>
          ))}
          <label>
            既定プリセット
            <select
              value={draft.defaultPreset}
              onChange={(e) => setDraft({ ...draft, defaultPreset: e.target.value })}
            >
              {presets.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="hint">
          WebUIポート変更はランチャー自体の再起動後に反映。telaは127.0.0.1に固定。
        </p>
      </section>
      <section className="panel">
        <div className="section-title">
          <h2>サーバプリセット</h2>
          {pending && <span className="badge">未反映</span>}
        </div>
        <div className="toolbar">
          <PresetPicker
            value={presetQuery}
            presets={presets}
            disabled={working}
            editRequest={editRequest}
            onChange={changePresetQuery}
            onSelect={select}
            onNew={() => {
              setPresetQuery('');
              setDuplicating(false);
              setEditRequest((value) => value + 1);
            }}
            onCreate={() => {
              if (canCreate) void run(createPreset);
            }}
          />
          <button
            disabled={!selected || working}
            onClick={() => {
              setDuplicating(true);
              setPresetQuery(`${presetDisplayName(preset)}のコピー`);
              setEditRequest((value) => value + 1);
            }}
          >
            複製
          </button>
          <button
            disabled={!selected || working}
            onClick={() =>
              run(async () => {
                if (!confirm(`${presetDisplayName(preset)}を削除しますか？`)) return;
                await api.deletePreset(preset.name);
                const next = presets.find((p) => p.name !== preset.name);
                if (next) select(next);
                await onRefresh();
              })
            }
          >
            削除
          </button>
        </div>
        <div className="model-setting">
          <h3 id="checkpoint-heading">チェックポイント {restartHint}</h3>
          <div className="model-input-row">
            <select
              aria-labelledby="checkpoint-heading"
              value={preset.checkpoint}
              onChange={(e) => setPreset({ ...preset, checkpoint: e.target.value })}
            >
              {options('diffusion_models', preset.checkpoint, '選択してください')}
            </select>
            {quantField('dit')}
          </div>
        </div>
        <div className="model-setting">
          <h3 id="text-encoder-heading">テキストエンコーダー {restartHint}</h3>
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
        <div className="model-setting">
          <h3 id="video-vae-heading">VAE 映像 {restartHint}</h3>
          <div className="model-input-row">
            <select
              aria-labelledby="video-vae-heading"
              value={preset.videoVae || ''}
              onChange={(event) => setPreset({ ...preset, videoVae: event.target.value })}
            >
              {options('vae', preset.videoVae || '', 'tela既定')}
            </select>
            {quantField('vae-video-dec')}
          </div>
        </div>
        <div className="model-setting">
          <h3 id="audio-vae-heading">VAE 音声 {restartHint}</h3>
          <select
            aria-labelledby="audio-vae-heading"
            value={preset.audioVae || ''}
            onChange={(event) => setPreset({ ...preset, audioVae: event.target.value })}
          >
            {options('vae', preset.audioVae || '', 'tela既定')}
          </select>
        </div>
        <h3>LoRA {restartHint}</h3>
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
              {options('loras', l.file, '選択')}
            </select>
            <input
              aria-label="LoRA強度"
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
              <option value="">自動</option>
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
            setPreset({ ...preset, loras: [...preset.loras, { file: '', strength: 1, mode: '' }] })
          }
        >
          ＋ LoRAを追加
        </button>
        <div className="model-setting">
          <h3 id="plato-key-heading">plato-key {restartHint}</h3>
          <select
            aria-labelledby="plato-key-heading"
            value={preset.platoKey}
            onChange={(e) => setPreset({ ...preset, platoKey: e.target.value })}
          >
            {options('plato_keys', preset.platoKey)}
          </select>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={preset.spark}
            onChange={(e) => setPreset({ ...preset, spark: e.target.checked })}
          />
          Spark
        </label>
        <fieldset className="form-defaults">
          <legend>生成設定の既定値</legend>
          <div className="two-col">
            <label>
              STEPS
              <input
                type="number"
                min="1"
                step="1"
                value={defaultValues.steps}
                onChange={(e) =>
                  changeDefault('steps', e.target.value === '' ? undefined : Number(e.target.value))
                }
              />
            </label>
            <label>
              CFG
              <input
                type="number"
                min="0"
                step="0.1"
                value={defaultValues.cfg}
                onChange={(e) =>
                  changeDefault('cfg', e.target.value === '' ? undefined : Number(e.target.value))
                }
              />
            </label>
          </div>
          <label>
            Sampler
            <select
              value={defaultValues.sampler}
              onChange={(e) => changeDefault('sampler', e.target.value)}
            >
              {samplers.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <p className="hint">
            このプリセットの生成フォームに使用します。既定値だけの変更は「保存」で反映できます。
          </p>
        </fieldset>
        <details>
          <summary>extraFlags / フォーム初期値</summary>
          <p className="hint">
            extraFlagsは引数ごとのJSON配列。自己責任で指定してください。シェル構文は使えません。
          </p>
          <textarea
            aria-label="extraFlags"
            rows={4}
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
          />
          <label>
            defaults（生成フォーム初期値）
            <textarea rows={5} value={defaults} onChange={(e) => setDefaults(e.target.value)} />
          </label>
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
            起動コマンド確認
          </button>
          {preview && (
            <button
              onClick={() =>
                run(async () => {
                  await navigator.clipboard.writeText(preview);
                  notify('コピーしました');
                })
              }
            >
              コピー
            </button>
          )}
        </div>
        {preview && <pre>{preview}</pre>}
        <div className="toolbar actions">
          <button
            disabled={!canSave || working || status?.busy}
            onClick={() =>
              run(async () => {
                await save();
                notify('設定とプリセットを保存しました');
              })
            }
          >
            保存
          </button>
          <button
            className="primary"
            disabled={!canSave || working || status?.external || status?.busy}
            onClick={() =>
              run(async () => {
                const p = await save();
                await onRestart(p);
              })
            }
          >
            保存してtela再起動
          </button>
        </div>
      </section>
      {browse && (
        <div className="modal-backdrop">
          <section className="modal panel">
            <div className="section-title">
              <h2>フォルダ参照</h2>
              <button onClick={() => setBrowse(null)}>閉じる</button>
            </div>
            <p className="hint">
              {browse.field === 'telaPath'
                ? 'バイナリを置いたフォルダを選択します。ファイル名は入力欄で指定できます。'
                : browse.field === 'saveDirectory'
                  ? 'MP4とJSONの保存先フォルダを選択してください。'
                  : '既存モデルのルートを選択してください。'}
            </p>
            <div className="input-row">
              <input value={browsePath} onChange={(e) => setBrowsePath(e.target.value)} />
              <button onClick={() => run(() => openBrowse(browse.field, browsePath))}>移動</button>
            </div>
            <button onClick={() => run(() => openBrowse(browse.field, browse.parent))}>
              ↑ 親フォルダ
            </button>
            <div className="folder-list">
              {browse.directories.map((d) => (
                <button
                  key={d}
                  onClick={() => run(() => openBrowse(browse.field, `${browse.path}/${d}`))}
                >
                  ▸ {d}
                </button>
              ))}
            </div>
            <button
              className="primary"
              onClick={() => {
                setDraft({
                  ...draft,
                  [browse.field]:
                    browse.field === 'telaPath' ? `${browse.path}\\tela.exe` : browse.path,
                });
                setBrowse(null);
              }}
            >
              このフォルダを使用
            </button>
          </section>
        </div>
      )}
    </div>
  );
}
