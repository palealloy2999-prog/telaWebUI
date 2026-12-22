import { localizeError } from './response.mjs';
import { isActiveJob, isPendingJob, isHistoryJob } from '../../shared/job-state.mjs';
import { errorMessage } from './ui-utils';
import { JobCard, PreviewPlaceholder } from './JobCard';
import { GenerationSettings } from './GenerationSettings';
import { PromptPanel } from './PromptPanel';
import { HistoryPanel } from './HistoryPanel';
import { Help } from './Help';
import { References } from './References';
import { ResourceMeters } from './ResourceMeters';
import { Settings } from './Settings';
import { formDefaults } from './generation.mjs';

import { useSyncExternalStore, useState, useRef, useCallback, useEffect } from 'react';
import { tr, locale, subscribeLocale } from './i18n.mjs';
import { historyKind } from '../../shared/history.mjs';
import { EngineBar } from './EngineBar';
import { workspaceStores } from './store';
import { api } from './api';
import type { Preset, JobRecord } from './types';
import { useAppSession } from './useAppSession';
import { useGenerationActions } from './useGenerationActions';
export default function App() {
  useSyncExternalStore(subscribeLocale, locale);
  const [image, setImage] = useState(false);
  const [tab, setTab] = useState('generate'),
    [dirty, setDirty] = useState(false),
    [notice, setNotice] = useState('');
  const [importedPreset, setImportedPreset] = useState<Preset>();
  const [switching, setSwitching] = useState(false);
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

  const session = useAppSession(image, notify);
  const {
    config,
    settings,
    presets,
    status,
    setStatus,
    health,
    limits,
    autoSave,
    setAutoSave,
    videoPreview,
    embedMetadata,
    setEmbedMetadata,
    initError,
    inputLoaded,
    upscaleCatalog,
    loadPreset,
    directories,
    sessionLoaded,
    directory,
    setDirectory,
    generationPreset,
    lifecycle: { jobs, loaded, clock, saving, save },
  } = session;
  const {
    params,
    patch,
    changeAdvanced,
    applyRestore,
    restore,
    submit,
    sending,
    llmBusy,
    stoppingLlm,
    executing,
    stopLlm,
    llmContext,
    promptProps,
  } = useGenerationActions(session.generation, switching, notify);
  const saveDirectory = image ? config?.imageSaveDirectory : config?.saveDirectory;
  const configuredDefaults = formDefaults(generationPreset?.defaults);
  async function restart(preset: Preset) {
    if (sending) {
      notify(tr('waitRefs'));
      return;
    }
    setSwitching(true);
    try {
      setStatus(await api.restart(preset, false, params.upscale));
      setImportedPreset(undefined);
      notify(tr('ready'));
    } finally {
      setSwitching(false);
    }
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
        <Help topic={image ? 'pngMeta' : 'meta'}>{tr('meta')}</Help>
      </label>
    );
  }
  const launchError = status?.lastError || initError;
  const engineState = status?.busy ? 'loading' : health?.ready ? 'online' : '';
  const activeJobs = jobs.filter(isActiveJob).reverse();
  const page = useRef({ image, tab });
  if (page.current.image !== image || page.current.tab !== tab) page.current = { image, tab };
  async function addPicture(src: string, video: boolean, savedPath?: string) {
    try {
      const start = page.current;
      const response = await fetch(src);
      if (!response.ok) throw Error(tr('expired'));
      const blob = await response.blob();
      if (blob.type !== 'image/png') throw Error('Invalid PNG');
      const id = crypto.randomUUID(),
        file = new File([blob], savedPath?.split(/[\\/]/).pop() || 'tela-' + id + '.png', {
          type: 'image/png',
        });
      const target = workspaceStores(!video).references.getState();
      target.set([
        ...target.items,
        {
          kind: 'picture',
          enabled: true,
          file,
          name: file.name,
          id,
          thumbUrl: URL.createObjectURL(file),
        },
      ]);
      if (start !== page.current) return;
      setImage(!video);
      setTab('generate');
    } catch (e) {
      notify(errorMessage(e));
    }
  }
  const pageJobs = jobs.filter((j) => historyKind(j) === (image ? 'image' : 'video'));
  const currentJobs = activeJobs.length ? activeJobs : pageJobs.slice(0, 1);
  const limit = image ? limits.image : limits.video;
  const historyJobs = pageJobs.filter(isHistoryJob).slice(0, limit);
  const renderJob = (job: JobRecord, primary = false) => {
    const same = historyKind(job) === (image ? 'image' : 'video');
    return (
      <JobCard
        key={job.localId}
        job={job}
        videoStage={primary && !image && same}
        showPreview={tab === 'generate' && videoPreview}
        clock={clock}
        directory={historyKind(job) === 'image' ? directories.image : directories.video}
        busy={status?.busy}

        canRestore={same && inputLoaded && !executing}
        canReplay={same && !sending && inputLoaded && !llmBusy}
        saving={saving}
        metadata={metadataCheckbox()}
        notify={notify}
        onUsePicture={addPicture}
        restore={restore}
        submit={submit}
        save={save}
      />
    );
  };
  return (
    <>
      <header className="topbar">
        <div className="header-inner">
          <div className="header-left">
            <a className="brand" href="/">
              telaWebUI
            </a>
            <nav aria-label={tr('tabs')}>
              {[false, true].map((isImage) => (
                <button
                  key={String(isImage)}
                  disabled={!sessionLoaded || executing || sending}
                  className={tab === 'generate' && image === isImage ? 'selected' : ''}
                  aria-current={tab === 'generate' && image === isImage ? 'page' : undefined}
                  onClick={() => {
                    setImage(isImage);
                    setTab('generate');
                  }}
                >
                  {isImage ? 'Image' : 'Video'}
                </button>
              ))}
              <button
                className={tab === 'settings' ? 'selected' : ''}
                aria-current={tab === 'settings' ? 'page' : undefined}
                onClick={() => setTab('settings')}
              >
                Settings {dirty && <span className="badge">{tr('unsaved')}</span>}
              </button>
            </nav>
          </div>
          <div className="header-right">
            <div className="top-meta">
              <span className={`status-dot ${engineState}`} />
              {engineState === 'loading'
                ? 'LOADING ENGINE'
                : engineState === 'online'
                  ? 'READY TO CREATE'
                  : 'ENGINE OFFLINE'}
            </div>
            <ResourceMeters memory={status?.memory} health={health} />
          </div>
        </div>
      </header>
      <main>
        {notice && (
          <div role="status" className="notice">
            <span>{notice}</span>
            <button aria-label={tr('dismiss')} onClick={dismissNotice}>
              ×
            </button>
          </div>
        )}
        {launchError && (
          <div role="alert" className="warning">
            {localizeError(launchError)}
          </div>
        )}
        <div hidden={tab !== 'generate'}>
          <div className="workspace" key={image ? 'image' : 'video'} inert={!inputLoaded}>
            <GenerationSettings
              image={image}
              params={params}
              patch={patch}
              generationPreset={generationPreset}
              presets={presets}
              loadPreset={loadPreset}
              editPreset={(preset) => {
                setImportedPreset(structuredClone(preset));
                setTab('settings');
              }}
              changeAdvanced={changeAdvanced}
              applyRestore={applyRestore}
              notify={notify}
              upscaleCatalog={upscaleCatalog}
            />
            <References
              key={String(image)}
              image={image}
              notify={notify}
              active={tab === 'generate' && inputLoaded}
            />
            <PromptPanel
              image={image}
              params={params}
              patch={patch}
              {...promptProps}
              sending={sending}
              ready={inputLoaded && !!generationPreset}
              queuing={jobs.some(isPendingJob)}
              submit={submit}
              configuredDefaults={configuredDefaults}
            />
            <section className="panel current-jobs">
              <div className="section-title">
                <h2>
                  <Help topic="jobs">{tr('jobs')}</Help>
                </h2>
                <span className="counter">{activeJobs.length} active</span>
              </div>
              {!loaded ? (
                <p className="hint">{tr('loading')}</p>
              ) : currentJobs.length ? (
                <div className="current-job-list">
                  {currentJobs.map((job, index) => renderJob(job, index === 0))}
                </div>
              ) : (
                <div className={image ? 'empty-state' : 'video-stage empty-state'}>
                  <PreviewPlaceholder image={image} />
                </div>
              )}
            </section>
          </div>
          <HistoryPanel
            image={image}
            historyJobs={historyJobs}
            limit={limit}
            renderJob={(job) => renderJob(job)}
            loaded={loaded}
            saveDirectory={saveDirectory}
            directory={directory}
            setDirectory={setDirectory}
            setTab={setTab}
            notify={notify}
            autoSave={autoSave}
            setAutoSave={setAutoSave}
            embedMetadata={embedMetadata}
            metadataCheckbox={metadataCheckbox}
          />
        </div>
        {config && (
          <div hidden={tab !== 'settings'}>
            <Settings
              modelLocked={jobs.some(isPendingJob) || sending}
              upscaleCatalog={upscaleCatalog}
              {...settings}
              active={tab === 'settings'}
              llmContext={tab === 'settings' ? llmContext : undefined}
              config={config}

              status={status}
              limits={limits}
              notify={notify}
              dirtyChange={setDirty}
              importedPreset={importedPreset}
            />
          </div>
        )}
      </main>

      <EngineBar
        engineState={engineState}
        status={status}
        health={health}
        jobs={jobs}
        llmBusy={llmBusy}
        stoppingLlm={stoppingLlm}
        stopLlm={stopLlm}
        switching={switching}
        canStart={!!generationPreset}
        start={async () => {
          if (generationPreset) await restart(generationPreset);
        }}
        setStatus={setStatus}
        notify={notify}
      />
    </>
  );
}
