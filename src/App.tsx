import { useCallback, useEffect, useRef, useState } from 'react';
import { api, toDataUri } from './api';
import { References } from './References';
import { JobVideo } from './JobVideo';
import { Settings } from './Settings';
import samplers from './generated/samplers.json';
import { captureGeneration, restoreGenerationRefs } from './persistence.mjs';
import { initializeUserState } from './user-state.mjs';
import {
  aspectRatios,
  megapixelChoices,
  resolutionFor,
  framesForSeconds,
  nextSeed,
  formatSeconds,
  remainingSeconds,
  formDefaults,
} from './generation.mjs';
import {
  advancedKeys,
  buildRequest,
  matchRefs,
  numbered,
  refWarnings,
  requestPreview,
} from './request.mjs';
import { initialParams, useForm, useJobs, useRefs } from './store';
import { chooseDirectory, readState, saveJob } from './storage';
import type { SaveDirectory } from './storage';
import type {
  Config,
  GenerateParams,
  SavedGeneration,
  Health,
  JobRecord,
  LauncherStatus,
  Model,
  Preset,
  RefItem,
  ImportedMetadata,
  TelaVideo,
} from './types';

const template = [
  'subject_definitions',
  'summary',
  'retention_analysis',
  'detailed_description',
  'overall_soundscape',
  'non_diegetic_music',
]
  .map((s) => `${s}:\n\n`)
  .join('\n');
const active = (j: JobRecord) => ['submitting', 'queued', 'in_progress'].includes(j.status);
const engineKey = (preset?: Preset | null) =>
  JSON.stringify(
    [
      'checkpoint',
      'quant',
      'loras',
      'textEncoder',
      'videoVae',
      'audioVae',
      'platoKey',
      'spark',
      'extraFlags',
    ].map((key) =>
      ['videoVae', 'audioVae'].includes(key)
        ? preset?.[key as keyof Preset] || ''
        : preset?.[key as keyof Preset],
    ),
  );
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));
const statusNames = {
  submitting: '送信中',
  queued: '待機中',
  in_progress: '生成中',
  completed: '完了',
  failed: '失敗 / 中止',
};
export default function App() {
  const [tab, setTab] = useState('generate'),
    [dirty, setDirty] = useState(false),
    [notice, setNotice] = useState('');
  const [config, setConfig] = useState<Config>(),
    [presets, setPresets] = useState<Preset[]>([]),
    [status, setStatus] = useState<LauncherStatus>();
  const [health, setHealth] = useState<Health>(),
    [models, setModels] = useState<Model[]>([]),
    [logs, setLogs] = useState<string[]>([]),
    [showLogs, setShowLogs] = useState(false);
  const [sending, setSending] = useState(false),
    [switching, setSwitching] = useState(false),
    [missing, setMissing] = useState<JobRecord['refs']>([]);
  const [directory, setDirectory] = useState<SaveDirectory>(),
    [autoSave, setAutoSave] = useState(true),
    [embedMetadata, setEmbedMetadata] = useState(true),
    [saving, setSaving] = useState<string>();
  const [importedPreset, setImportedPreset] = useState<Preset>();
  const [initError, setInitError] = useState('');
  const [inputLoaded, setInputLoaded] = useState(false);
  const [clock, setClock] = useState(Date.now());
  const { prompt, params, setPrompt, setParams } = useForm(),
    refs = useRefs((s) => s.items),
    jobs = useJobs((s) => s.items),
    loaded = useJobs((s) => s.loaded);
  const promptArea = useRef<HTMLTextAreaElement>(null),
    appliedKey = useRef('');
  const configuredDefaults = formDefaults(
    presets.find((p) => p.name === status?.presetName)?.defaults || status?.preset?.defaults,
  );
  const restoredInput = useRef(false),
    historyRestored = useRef(false);
  const hasRunningJob = jobs.some((job) => job.status === 'in_progress');
  useEffect(() => {
    if (!hasRunningJob) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasRunningJob]);
  const noticeTimer = useRef<number | undefined>(undefined);
  const dismissNotice = useCallback(() => {
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = undefined;
    setNotice('');
  }, []);
  const notify = useCallback(
    (message: string) => {
      window.clearTimeout(noticeTimer.current);
      setNotice(message);
      if (message) noticeTimer.current = window.setTimeout(dismissNotice, 5000);
    },
    [dismissNotice],
  );
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);
  const refresh = useCallback(async () => {
    const [c, p] = await Promise.all([api.config(), api.presets()]);
    setConfig(c);
    setPresets(p);
  }, []);
  useEffect(() => {
    if (!useForm.getState().prompt.trim()) setPrompt(template);
    refresh().catch((e) => setInitError(errorMessage(e)));
    initializeUserState(api, readState)
      .then((value) => {
        const records = value.records as JobRecord[],
          dir = value.dir as SaveDirectory | undefined,
          auto = value.auto as boolean,
          saved = value.saved as SavedGeneration | undefined;
        historyRestored.current = true;
        useJobs.getState().load(
          (records || []).map((j) =>
            j.status === 'submitting'
              ? {
                  ...j,
                  status: 'failed',
                  error:
                    'ページ終了時に送信結果を確認できませんでした。重複送信を避けるためサーバログを確認してください。',
                }
              : j,
          ),
        );
        setDirectory(dir);
        setAutoSave(auto ?? true);
        setEmbedMetadata(value.embed);
        if (saved) {
          try {
            const restoredRefs = restoreGenerationRefs(saved) as RefItem[];
            setPrompt(saved.prompt.trim() ? saved.prompt : template);
            setParams(saved.params);
            useRefs.getState().set(restoredRefs);
            restoredInput.current = true;
          } catch (e) {
            notify(`保存した入力の復元に失敗しました: ${errorMessage(e)}`);
          }
        }
        setInputLoaded(true);
      })
      .catch((e) => {
        notify(`履歴読込失敗: ${errorMessage(e)}`);
        useJobs.getState().load([]);
        setInputLoaded(true);
      });
  }, [refresh, notify, setPrompt, setParams]);
  useEffect(() => {
    if (loaded && historyRestored.current)
      api.saveHistory(jobs).catch((e) => notify(`履歴保存失敗: ${errorMessage(e)}`));
  }, [jobs, loaded, notify]);
  useEffect(() => {
    let live = true;
    const poll = async () => {
      const [s, h, m, l] = await Promise.allSettled([
        api.status(),
        api.health(),
        api.models(),
        api.logs(),
      ]);
      if (!live) return;
      if (s.status === 'fulfilled') setStatus(s.value);
      setHealth(h.status === 'fulfilled' ? h.value : undefined);
      setModels(m.status === 'fulfilled' ? m.value : []);
      if (l.status === 'fulfilled') setLogs(l.value.lines);
    };
    void poll();
    const timer = setInterval(() => void poll(), 4000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    if (!inputLoaded || !presets.length || !status?.preset || status.external) return;
    const savedPreset = presets.find((p) => p.name === status.presetName) || status.preset;
    const defaults = savedPreset.defaults;
    const key = JSON.stringify({
      ...status.preset,
      defaults: { ...defaults, ...formDefaults(defaults) },
    });
    if (appliedKey.current !== key) {
      const first = appliedKey.current === '';
      appliedKey.current = key;
      if (first && restoredInput.current) return;
      const aspectRatio = defaults.aspectRatio || '16:9';
      const megapixels = defaults.megapixels ?? 1.5;
      const durationS = defaults.durationS ?? 5;
      setParams({
        ...initialParams(),
        ...defaults,
        ...formDefaults(defaults),
        aspectRatio,
        megapixels,
        durationS,
        size: resolutionFor(aspectRatio, megapixels),
        frames: framesForSeconds(durationS),
        spark: status.preset.spark,
        model: '',
        advanced: defaults.advanced || {},
      });
    }
  }, [status, presets, inputLoaded, setParams]);
  const monitors = useRef(new Map<string, () => void>());
  const saveContext = useRef({
    directory,
    autoSave,
    embedMetadata,
    saveDirectory: config?.saveDirectory,
  });
  saveContext.current = {
    directory,
    autoSave,
    embedMetadata,
    saveDirectory: config?.saveDirectory,
  };
  const save = useCallback(
    async (job: JobRecord, interactive = true) => {
      if (!job.telaJobId) return;
      setSaving(job.localId);
      try {
        let savedPath: string;
        if (saveContext.current.saveDirectory) {
          savedPath = (await api.saveOutput(job, saveContext.current.embedMetadata)).savedPath;
        } else {
          let dir = saveContext.current.directory;
          if (!dir && interactive) {
            dir = await chooseDirectory();
            setDirectory(dir);
          }
          if (!dir)
            throw new Error(
              '設定画面で保存先のフルパスを指定するか、保存先フォルダを選択してください',
            );
          savedPath = await saveJob(
            job,
            api.content(job.telaJobId),
            dir,
            interactive,
            saveContext.current.embedMetadata,
          );
        }
        useJobs.getState().update(job.localId, { savedPath });
        notify('保存しました');
      } catch (e) {
        notify(`保存失敗: ${errorMessage(e)}`);
      } finally {
        setSaving(undefined);
      }
    },
    [notify],
  );
  useEffect(() => {
    for (const job of jobs) {
      if (!job.telaJobId || !active(job) || monitors.current.has(job.localId)) continue;
      const id = job.localId,
        serverId = job.telaJobId;
      const update = (video: TelaVideo) => {
        const old = useJobs.getState().items.find((j) => j.localId === id);
        if (!old || !active(old)) return;
        const patch: Partial<JobRecord> = {
          status: video.status,
          progress: video.progress,
          elapsedS: video.elapsed_s,
          elapsedUpdatedAt: Date.now(),
          result: video,
          error: video.error?.message,
          connectionError: undefined,
        };
        if (video.status === 'completed' || video.status === 'failed')
          patch.completedAt = Date.now();
        useJobs.getState().update(id, patch);
        if (video.status === 'completed' && saveContext.current.autoSave)
          void save({ ...old, ...patch }, false);
      };
      const close = api.events(serverId, update, () => {
        useJobs.getState().update(id, { connectionError: '進捗接続を再試行中' });
      });
      // A polling fallback also detects expired / removed jobs when EventSource retries a 404.
      const timer = setInterval(() => {
        api
          .video(serverId)
          .then(update)
          .catch((e) => {
            if (/not found|見つかりません/i.test(errorMessage(e)))
              useJobs.getState().update(id, {
                status: 'failed',
                error: 'サーバにジョブがありません（再起動・削除・期限切れ）',
              });
          });
      }, 5000);
      monitors.current.set(id, () => {
        close();
        clearInterval(timer);
      });
    }
    for (const [id, close] of monitors.current)
      if (!jobs.some((j) => j.localId === id && active(j))) {
        close();
        monitors.current.delete(id);
      }
  }, [jobs, save]);
  useEffect(() => {
    const map = monitors.current;
    return () => {
      for (const close of map.values()) close();
      map.clear();
    };
  }, []);
  function patch(patch: Partial<GenerateParams>) {
    setParams({ ...params, ...patch });
  }
  function changeAdvanced(key: string, value: string) {
    const advanced = { ...params.advanced };
    if (value) advanced[key] = value;
    else delete advanced[key];
    patch({ advanced });
  }
  function insert(text: string) {
    const textarea = promptArea.current,
      start = textarea?.selectionStart ?? prompt.length,
      end = textarea?.selectionEnd ?? start;
    setPrompt(prompt.slice(0, start) + text + prompt.slice(end));
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(start + text.length, start + text.length);
    });
  }
  async function restart(preset: Preset) {
    if (sending) {
      notify('参照を送信中です。送信完了後に再起動してください');
      return;
    }
    if (
      !confirm(
        `${preset.label}でtelaを再起動します。未保存の動画は再起動後に取得できなくなります。続けますか？`,
      )
    )
      return;
    let current: Health | undefined;
    try {
      current = await api.health();
    } catch {
      /* stopped */
    }
    const hasJobs = !!current && (current.jobs_queued > 0 || current.jobs_in_progress > 0);
    if (hasJobs && !confirm('実行中・待機中のジョブを中止して再起動しますか？')) return;
    setSwitching(true);
    try {
      setStatus(await api.restart(preset, hasJobs));
      setImportedPreset(undefined);
      notify('telaの準備が完了しました');
    } finally {
      setSwitching(false);
    }
  }
  function restore(job: JobRecord): RefItem[] | null {
    setPrompt(job.prompt);
    setParams(structuredClone(job.params));
    const matches = matchRefs(job.refs, useRefs.getState().items) as (RefItem | null)[];
    const absent = job.refs.filter((m, i) => m.enabled && !matches[i]);
    setMissing(absent);
    setTab('generate');
    // Keep additional dropped files so missing references can be reattached without losing them.
    const matched = matches.filter((r): r is RefItem => !!r);
    const ids = new Set(matched.map((r) => r.id));
    useRefs.getState().set([
      ...matched,
      ...useRefs
        .getState()
        .items.filter((r) => !ids.has(r.id))
        .map((r) => ({ ...r, enabled: false })),
    ]);
    if (absent.length) {
      notify(
        `参照が不足しています: ${absent.map((r) => r.name).join(', ')}。再ドロップして復元を再実行してください。`,
      );
      return null;
    }
    return matched;
  }
  function importMetadata(metadata: ImportedMetadata) {
    setPrompt(metadata.prompt);
    setParams({ ...initialParams(), ...metadata.params, seedMode: 'fix' });
    restoredInput.current = true;
    const matches = matchRefs(metadata.refs, useRefs.getState().items) as (RefItem | null)[];
    const absent = metadata.refs.filter((ref, i) => ref.enabled && !matches[i]);
    setMissing(absent);
    const found = matches.filter((ref): ref is RefItem => !!ref);
    const ids = new Set(found.map((ref) => ref.id));
    useRefs.getState().set([
      ...found,
      ...useRefs
        .getState()
        .items.filter((ref) => !ids.has(ref.id))
        .map((ref) => ({ ...ref, enabled: false })),
    ]);
    setImportedPreset(
      metadata.preset
        ? { ...metadata.preset, defaults: { ...metadata.params, seedMode: 'fix' } }
        : undefined,
    );
    setTab('generate');
    notify(
      `METAからプロンプト・設定を復元しました。${absent.length ? '不足する参照素材を追加してください。' : ''}${metadata.preset ? 'モデル・LoRAの起動設定は設定タブに復元しました。' : ''}`,
    );
  }
  function metadataCheckbox() {
    return (
      <label className="check">
        <input
          type="checkbox"
          checked={embedMetadata}
          onChange={(event) => {
            setEmbedMetadata(event.target.checked);
            api
              .savePreferences({ autoSave, embedMetadata: event.target.checked })
              .catch((error) => notify(errorMessage(error)));
          }}
        />
        META情報を埋め込む
      </label>
    );
  }
  async function submit(job?: JobRecord) {
    if (sending || !inputLoaded) return;
    if (!job && importedPreset && engineKey(importedPreset) !== engineKey(status?.preset)) {
      setTab('settings');
      notify('METAのモデル・LoRA設定を保存して、telaを再起動してください。');
      return;
    }
    let inputRefs = refs,
      inputParams = params,
      inputPrompt = prompt;
    if (job) {
      const restored = restore(job);
      if (!restored) return;
      if (!status?.preset || JSON.stringify(job.preset) !== JSON.stringify(status.preset)) {
        notify('再実行前に履歴と同じサーバプリセットを適用してください');
        return;
      }
      inputRefs = restored;
      inputParams = job.params;
      inputPrompt = job.prompt;
    } else if (
      missing.length &&
      !confirm('不足している参照があります。現在の参照構成で新しいジョブを送信しますか？')
    )
      return;
    setSending(true);
    let record: JobRecord | undefined;
    try {
      buildRequest(inputPrompt, inputParams, []);
      if (!job) {
        inputParams = {
          ...inputParams,
          ...formDefaults(inputParams, configuredDefaults),
          seed: nextSeed(inputParams.seed, inputParams.seedMode || 'fix'),
        };
        setParams(inputParams);
      }
      const enabled = inputRefs.filter((r) => r.enabled);
      const estimated =
        enabled.reduce((sum, r) => sum + Math.ceil(r.file.size / 3) * 4 + 200, 0) +
        inputPrompt.length * 4;
      if (estimated > 256 * 1024 * 1024)
        throw new Error('参照が256MBのリクエスト上限を超えます。動画・音声を短くしてください');
      if (
        estimated > 220 * 1024 * 1024 &&
        !confirm('リクエストが上限256MBに近づいています。送信しますか？')
      )
        return;
      await api.saveGeneration(captureGeneration(inputPrompt, inputParams, inputRefs));
      const dataRefs = await Promise.all(enabled.map((r) => toDataUri(r.file)));
      const payload = buildRequest(inputPrompt, inputParams, dataRefs);
      if (new Blob([JSON.stringify(payload)]).size > 256 * 1024 * 1024)
        throw new Error('本文が256MBを超えています');
      record = {
        localId: crypto.randomUUID(),
        status: 'submitting',
        progress: 0,
        elapsedS: 0,
        createdAt: Date.now(),
        prompt: inputPrompt,
        params: structuredClone(inputParams),
        requestParameters: requestPreview(payload),
        refs: inputRefs.map((r) => ({
          id: r.id,
          name: r.name,
          kind: r.kind,
          enabled: r.enabled,
          sourcePath: r.sourcePath || r.file.webkitRelativePath || r.name,
          bytes: r.file.size,
          lastModified: r.file.lastModified,
          width: r.width,
          height: r.height,
          durationS: r.durationS,
        })),
        presetName: status?.external ? '外部起動・構成不明' : status?.presetName || '不明',
        preset: status?.preset || undefined,
        version: health?.version,
        serverGeneration: status?.generation,
      };
      useJobs.getState().add(record);
      const video = await api.submit(payload);
      useJobs.getState().update(record.localId, {
        telaJobId: video.id,
        status: video.status,
        progress: video.progress,
      });
      setMissing([]);
      notify('ジョブをキューに追加しました');
    } catch (e) {
      if (record)
        useJobs.getState().update(record.localId, { status: 'failed', error: errorMessage(e) });
      notify(errorMessage(e));
    } finally {
      setSending(false);
    }
  }
  const warnings = refWarnings(prompt, refs);
  const launchError = status?.lastError || initError;
  const gpuMemory =
    status?.memory?.gpu ??
    (health
      ? {
          usedMiB: Math.max(0, health.vram_total_mb - health.vram_free_mb),
          totalMiB: health.vram_total_mb,
        }
      : undefined);
  const activeJobs = jobs.filter(active).reverse();
  const currentJobs = activeJobs.length ? activeJobs : jobs.slice(0, 1);
  const historyJobs = jobs.filter((job) => !active(job)).slice(0, 5);
  const renderJob = (job: JobRecord) => {
    const wallMs = job.result?.tela?.wall_ms;
    let elapsed =
      job.elapsedS > 0
        ? job.elapsedS
        : typeof wallMs === 'number'
          ? wallMs / 1000
          : job.status === 'in_progress'
            ? 0
            : undefined;
    if (job.status === 'in_progress' && job.elapsedUpdatedAt && !job.connectionError)
      elapsed = job.elapsedS + Math.max(0, (clock - job.elapsedUpdatedAt) / 1000);
    return (
      <article key={job.localId} className="panel job-card">
        <div className="section-title">
          <span className={`job-status ${job.status}`}>{statusNames[job.status]}</span>
          <small>{new Date(job.createdAt).toLocaleString('ja-JP')}</small>
        </div>
        <div className="job-duration">
          {job.status === 'in_progress' ? (
            <>
              <span>経過時間：{formatSeconds(elapsed)}</span>
              <span title="進捗率から計算した概算です">
                残り推定時間：{formatSeconds(remainingSeconds(elapsed ?? 0, job.progress))}
              </span>
            </>
          ) : job.status === 'completed' ? (
            <span>生成時間：{formatSeconds(elapsed)}</span>
          ) : job.status === 'failed' ? (
            <span>実行時間：{formatSeconds(elapsed)}</span>
          ) : (
            <span>生成待ち</span>
          )}
        </div>
        {job.status === 'completed' && job.telaJobId ? (
          <JobVideo job={job} directory={directory} />
        ) : (
          <div className="job-progress">
            <progress max="100" value={job.progress} />
            <span>{Math.round(job.progress)}%</span>
          </div>
        )}
        {job.status === 'completed' && !job.savedPath && (
          <p className="hint">動画を保存すると、リロード後も履歴から再生できます。</p>
        )}
        {job.error && <p className="inline-warning">{job.error}</p>}
        {job.connectionError && active(job) && <p className="hint">{job.connectionError}</p>}
        <p className="job-prompt">{job.prompt}</p>
        <div className="job-meta">
          <span>
            {job.params.size} · {job.params.frames}f
          </span>
          <span>seed {job.params.seed}</span>
          <span>{job.preset?.label || job.presetName}</span>
        </div>
        {job.result?.tela && (
          <details>
            <summary>計測内訳</summary>
            <div className="timings">
              {Object.entries(job.result.tela).map(([key, val]) => (
                <span key={key}>
                  {key} <b>{typeof val === 'number' ? val.toFixed(1) : String(val)}</b>
                </span>
              ))}
            </div>
          </details>
        )}
        <div className="toolbar">
          <button onClick={() => restore(job)}>フォームへ復元</button>
          <button disabled={sending || !health?.ready} onClick={() => void submit(job)}>
            同じ条件で再実行
          </button>
          {job.status === 'completed' && (
            <>
              <button disabled={saving === job.localId} onClick={() => void save(job)}>
                {saving === job.localId ? '保存中…' : '保存'}
              </button>
              {metadataCheckbox()}
            </>
          )}
          {active(job) && job.telaJobId && (
            <button
              onClick={() =>
                api
                  .cancel(job.telaJobId!)
                  .then(() =>
                    useJobs.getState().update(job.localId, {
                      status: 'failed',
                      error: 'キャンセルしました',
                    }),
                  )
                  .catch((e) => notify(errorMessage(e)))
              }
            >
              キャンセル
            </button>
          )}
        </div>
        {job.savedPath && <small className="saved">✓ 保存済み</small>}
        <details>
          <summary>パラメータ詳細</summary>
          <pre>
            {JSON.stringify(
              {
                params: job.params,
                refs: job.refs,
                preset: job.preset,
                version: job.version,
              },
              null,
              2,
            )}
          </pre>
        </details>
        <details>
          <summary>telaへの送信パラメータ</summary>
          {job.requestParameters ? (
            <pre>{JSON.stringify(job.requestParameters, null, 2)}</pre>
          ) : (
            <p className="hint">送信内容の記録がありません。</p>
          )}
        </details>
      </article>
    );
  };
  return (
    <>
      <header className="topbar">
        <div className="header-left">
          <a className="brand" href="/">
            telaWebUI
          </a>
          <nav aria-label="画面切替">
            <button
              className={tab === 'generate' ? 'selected' : ''}
              aria-current={tab === 'generate' ? 'page' : undefined}
              onClick={() => setTab('generate')}
            >
              生成
            </button>
            <button
              className={tab === 'settings' ? 'selected' : ''}
              aria-current={tab === 'settings' ? 'page' : undefined}
              onClick={() => setTab('settings')}
            >
              設定 {dirty && <span className="badge">未保存</span>}
            </button>
          </nav>
        </div>
        <div className="header-right">
          <div className="top-meta">
            <span className={`status-dot ${health?.ready ? 'online' : ''}`} />
            {health?.ready ? 'READY TO CREATE' : status?.busy ? 'LOADING ENGINE' : 'ENGINE OFFLINE'}
          </div>
          <div className="memory-usage" title="システム全体の使用量 / 搭載量">
            <div>
              <span>VRAM</span>
              <strong>
                {gpuMemory
                  ? `${(gpuMemory.usedMiB / 1024).toFixed(1)} / ${(gpuMemory.totalMiB / 1024).toFixed(1)}`
                  : '— / —'}{' '}
                <small>GiB</small>
              </strong>
            </div>
            <div>
              <span>RAM</span>
              <strong>
                {status?.memory
                  ? `${(status.memory.ramUsedBytes / 1024 ** 3).toFixed(1)} / ${(status.memory.ramTotalBytes / 1024 ** 3).toFixed(1)}`
                  : '— / —'}{' '}
                <small>GiB</small>
              </strong>
            </div>
          </div>
        </div>
      </header>
      <main>
        {notice && (
          <div role="status" className="notice">
            <span>{notice}</span>
            <button aria-label="通知を閉じる" onClick={dismissNotice}>
              ×
            </button>
          </div>
        )}
        {launchError && (
          <div role="alert" className="warning">
            {launchError}
          </div>
        )}
        <div hidden={tab !== 'generate'}>
          <div className="workspace" inert={!inputLoaded}>
            <aside className="panel parameters">
              <div className="section-title">
                <h2>生成設定</h2>
                <span className="counter">VIDEO</span>
              </div>
              <label>
                チェックポイント
                <select value={params.model} onChange={(e) => patch({ model: e.target.value })}>
                  <option value="">サーバ既定：{status?.preset?.checkpoint || '未取得'}</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id} · {m.format} · {(m.bytes / 1e9).toFixed(1)} GB
                    </option>
                  ))}
                </select>
              </label>
              <div className="two-col">
                <label>
                  比率
                  <select
                    value={params.aspectRatio || ''}
                    onChange={(e) => {
                      const aspectRatio = e.target.value,
                        megapixels = params.megapixels ?? 1.5;
                      patch({
                        aspectRatio,
                        megapixels,
                        size: resolutionFor(aspectRatio, megapixels),
                      });
                    }}
                  >
                    {!params.aspectRatio && (
                      <option value="" disabled>
                        履歴の解像度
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
                  Mpx
                  <select
                    value={params.megapixels ?? ''}
                    onChange={(e) => {
                      const megapixels = Number(e.target.value),
                        aspectRatio = params.aspectRatio || '16:9';
                      patch({
                        aspectRatio,
                        megapixels,
                        size: resolutionFor(aspectRatio, megapixels),
                      });
                    }}
                  >
                    {params.megapixels === undefined && (
                      <option value="" disabled>
                        履歴の解像度
                      </option>
                    )}
                    {megapixelChoices.map((mp) => (
                      <option key={mp} value={mp}>
                        {Number.isInteger(mp) ? mp.toFixed(1) : mp}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <output className="hint" aria-label="計算後の幅と高さ">
                {params.size.replace('x', ' × ')} px
              </output>
              <div className="compact-field">
                <label>
                  時間（秒）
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
                <output className="hint" aria-label="フレーム数">
                  {params.frames}フレーム
                </output>
              </div>
              <div className="compact-field">
                <label>
                  Seed
                  <input
                    type="number"
                    min="0"
                    max="4294967295"
                    step="1"
                    value={params.seed}
                    onChange={(e) => patch({ seed: Number(e.target.value) })}
                  />
                </label>
                <select
                  aria-label="生成時のseed"
                  value={params.seedMode || 'fix'}
                  onChange={(e) =>
                    patch({ seedMode: e.target.value as GenerateParams['seedMode'] })
                  }
                >
                  <option value="increment">increment</option>
                  <option value="decrement">decrement</option>
                  <option value="random">random</option>
                  <option value="fix">fix</option>
                </select>
              </div>
              <div className="two-col">
                {(['steps', 'cfg'] as const).map((key) => (
                  <label key={key}>
                    {key.toUpperCase()}
                    <input
                      type="number"
                      step={key === 'cfg' ? '0.1' : '1'}
                      min={key === 'cfg' ? '0' : '1'}
                      value={params[key] ?? configuredDefaults[key]}
                      onChange={(e) =>
                        patch({ [key]: e.target.value ? +e.target.value : undefined })
                      }
                    />
                  </label>
                ))}
              </div>
              <label>
                Sampler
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
              <label>
                音声
                <select
                  value={params.audio}
                  onChange={(e) => patch({ audio: e.target.value as GenerateParams['audio'] })}
                >
                  <option value="generate">generate · 自動生成</option>
                  <option value="forced">forced · 強制生成</option>
                  <option value="none">none · なし</option>
                </select>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={params.spark ?? false}
                  onChange={(e) => patch({ spark: e.target.checked })}
                />
                Spark
              </label>
              <details>
                <summary>詳細パラメータ</summary>
                {[
                  ...advancedKeys,
                  ...Object.keys(params.advanced).filter((key) => !advancedKeys.includes(key)),
                ].map((key) => (
                  <div key={key}>
                    <label>
                      {key}
                      <input
                        placeholder="未指定"
                        value={params.advanced[key] || ''}
                        onChange={(e) => changeAdvanced(key, e.target.value)}
                      />
                    </label>
                    {!advancedKeys.includes(key) && (
                      <p className="hint">
                        {' '}
                        未対応{' '}
                        <button type="button" onClick={() => changeAdvanced(key, '')}>
                          削除
                        </button>
                      </p>
                    )}
                  </div>
                ))}
              </details>
              <div className="preset-box">
                <span className="eyebrow">SERVER PRESET</span>
                <strong>
                  {status?.external ? '外部起動・構成不明' : status?.preset?.label || '未起動'}
                </strong>
                <select
                  aria-label="適用するプリセット"
                  disabled={status?.external || status?.busy || switching}
                  value={status?.presetName || ''}
                  onChange={(e) => {
                    const p = presets.find((p) => p.name === e.target.value);
                    if (p) restart(p).catch((e) => notify(errorMessage(e)));
                  }}
                >
                  <option value="" disabled>
                    選択して起動
                  </option>
                  {presets.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            </aside>
            <References notify={notify} onMetadata={importMetadata} />
            <section className="panel prompt-panel">
              <div className="section-title">
                <h2>シーンプロンプト</h2>
                <span className="counter">{prompt.length.toLocaleString()} chars</span>
              </div>
              <div className="toolbar">
                <button onClick={() => setPrompt(prompt ? `${prompt}\n\n${template}` : template)}>
                  6節テンプレート
                </button>
                <button disabled title="将来のLM Studio連携用">
                  翻訳・展開
                </button>
              </div>
              <textarea
                ref={promptArea}
                className="prompt-input"
                spellCheck={false}
                placeholder={'Describe your scene…\n\n<Picture 1> を使って参照を指定できます。'}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
              <div className="tokens">
                {(numbered(refs) as (RefItem & { token: string })[])
                  .filter((r) => r.enabled)
                  .map((r) => (
                    <button key={r.id} onClick={() => insert(r.token)}>
                      {r.token}
                    </button>
                  ))}
              </div>
              {warnings.map((w) => (
                <p key={w} className="inline-warning">
                  △ {w}
                </p>
              ))}
              {missing.length > 0 && (
                <p className="inline-warning">
                  不足参照: {missing.map((r) => r.name).join(', ')}{' '}
                  <button onClick={() => setMissing([])}>現在の構成を使う</button>
                </p>
              )}
              <details>
                <summary>ネガティブプロンプト</summary>
                <textarea
                  rows={3}
                  value={params.promptNeg || ''}
                  onChange={(e) => patch({ promptNeg: e.target.value })}
                />
              </details>
              <div className="generate-actions">
                <span className="hint">生成はサーバのキューで順番に実行されます。</span>
                <div className="toolbar">
                  <button
                    disabled={!inputLoaded || !health?.ready || sending || switching}
                    onClick={() => void submit()}
                  >
                    キューに追加
                  </button>
                  <button
                    className="primary"
                    disabled={!inputLoaded || !health?.ready || sending || switching}
                    onClick={() => void submit()}
                  >
                    {sending ? '送信中…' : '生成する ↗'}
                  </button>
                </div>
              </div>
            </section>
            <section className="panel current-jobs">
              <div className="section-title">
                <h2>ジョブ</h2>
                <span className="counter">{activeJobs.length} active</span>
              </div>
              {!loaded ? (
                <p className="hint">読み込み中…</p>
              ) : currentJobs.length ? (
                <div className="current-job-list">{currentJobs.map(renderJob)}</div>
              ) : (
                <div className="empty-state">
                  <span>◇</span>
                  <p>生成したジョブがここに表示されます。</p>
                </div>
              )}
            </section>
          </div>
          <section className="history">
            <div className="section-title">
              <div>
                <p className="eyebrow">YOUR CREATIONS</p>
                <h2>
                  履歴 <span className="counter">{historyJobs.length}</span>
                </h2>
              </div>
              <div className="toolbar">
                <button
                  className="save-destination"
                  title={config?.saveDirectory ? '設定画面で保存先を変更' : '保存先フォルダを選択'}
                  onClick={() =>
                    config?.saveDirectory
                      ? setTab('settings')
                      : chooseDirectory()
                          .then((dir) => {
                            setDirectory(dir);
                            notify('保存先を設定しました');
                          })
                          .catch((e) => notify(errorMessage(e)))
                  }
                >
                  {config?.saveDirectory
                    ? '保存先設定'
                    : directory
                      ? '保存先を変更'
                      : '保存先を選択'}
                </button>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={autoSave}
                    onChange={(e) => {
                      setAutoSave(e.target.checked);
                      api
                        .savePreferences({ autoSave: e.target.checked, embedMetadata })
                        .catch((e) => notify(errorMessage(e)));
                    }}
                  />
                  自動保存
                </label>
                {metadataCheckbox()}
              </div>
            </div>
            {!loaded ? (
              <p>履歴を読み込み中…</p>
            ) : !historyJobs.length ? (
              <div className="empty-state">
                <span>◇</span>
                <h3>まだ履歴がありません</h3>
                <p>完了・失敗したジョブと設定がここに並びます。</p>
              </div>
            ) : (
              <div className="job-grid">{historyJobs.map(renderJob)}</div>
            )}
          </section>
        </div>
        {config && presets.length > 0 && (
          <div hidden={tab !== 'settings'}>
            <Settings
              config={config}
              presets={presets}
              status={status}
              onRefresh={refresh}
              onRestart={restart}
              notify={notify}
              dirtyChange={setDirty}
              importedPreset={importedPreset}
            />
          </div>
        )}
      </main>
      <footer className="engine-bar">
        <div className="engine-overview">
          <div>
            <span className={`status-dot ${health?.ready ? 'online' : ''}`} />
            <strong>{health?.ready ? 'Ready' : status?.busy ? 'Loading' : 'Offline'}</strong>
            <span>{health?.gpu || 'tela engine'}</span>
            <span>
              Queue {health?.jobs_queued ?? 0} · Active {health?.jobs_in_progress ?? 0}
            </span>
            <span>{health?.version ? `v${health.version}` : ''}</span>
          </div>
          <div className="toolbar">
            <button
              disabled={!health?.ready}
              onClick={() =>
                api
                  .free()
                  .then(() => notify('VRAM解放を要求しました'))
                  .catch((e) => notify(errorMessage(e)))
              }
            >
              VRAM解放
            </button>
            <button
              disabled={status?.external || status?.busy || switching}
              onClick={() => {
                if (status?.running) {
                  if (confirm('telaを停止します。実行中のジョブも中止しますか？'))
                    api
                      .stop(true)
                      .then(setStatus)
                      .catch((e) => notify(errorMessage(e)));
                } else {
                  const p = presets.find((p) => p.name === config?.defaultPreset);
                  if (p) restart(p).catch((e) => notify(errorMessage(e)));
                }
              }}
            >
              {status?.running ? 'tela停止' : 'tela起動'}
            </button>
            <button
              disabled={!status?.running || status.external || status.busy || switching}
              onClick={() => {
                const preset = presets.find((p) => p.name === status?.presetName) || status?.preset;
                if (preset) restart(preset).catch((e) => notify(errorMessage(e)));
              }}
            >
              tela再起動
            </button>
            <button onClick={() => setShowLogs(!showLogs)}>ログ {showLogs ? '▾' : '▴'}</button>
          </div>
        </div>
        {showLogs && <pre className="logs">{logs.join('\n') || 'まだログがありません'}</pre>}
      </footer>
    </>
  );
}
