import { localizeError } from './response.mjs';
import { isCancellableJob, isSavingJob } from '../../shared/job-state.mjs';
import { errorMessage } from './ui-utils';
import { tr, locale } from './i18n.mjs';
import { api } from './api';
import type { JobRecord } from './types';
import { historyKind } from '../../shared/history.mjs';
import { upscaleSize } from '../../shared/upscale.mjs';
import { VideoPreview } from './VideoPreview';
import { JobMedia } from './JobMedia';
import {
  seedWarning,
  remainingSeconds,
  formatSeconds,
  timingRows,
  generationStage,
  isUpscaling,
} from './generation.mjs';
import type { SaveDirectory } from './storage';
const statusNames = () => ({
  submitting: tr('sending'),
  queued: tr('waiting'),
  in_progress: tr('generating'),
  completed: tr('complete'),
  failed: tr('failed'),
});

export function PreviewPlaceholder({ image = false }: { image?: boolean }) {
  return <div className="preview-placeholder">{image ? 'IMAGE PREVIEW' : 'VIDEO PREVIEW'}</div>;
}

type Props = {
  job: JobRecord;
  videoStage: boolean;
  showPreview: boolean;
  clock: number;
  directory?: SaveDirectory;
  busy?: boolean;

  canRestore: boolean;
  canReplay: boolean;
  saving?: string;
  metadata: React.ReactNode;
  notify: (s: string) => void;
  onUsePicture: (src: string, video: boolean, path?: string) => void;
  restore: (job: JobRecord) => void;
  submit: (job: JobRecord) => void;
  save: (job: JobRecord) => void;
};
export function JobCard({
  job,
  videoStage,
  showPreview,
  clock,
  directory,
  busy,
  canRestore,
  canReplay,
  saving,
  metadata,
  notify,
  onUsePicture,
  restore,
  submit,
  save,
}: Props) {
  const still = historyKind(job) === 'image';
  const upscaling = isUpscaling(job);
  const wallMs = job.result?.tela?.wall_ms;
  const timings = timingRows(job.result?.tela ?? {});
  let elapsed =
    job.elapsedS > 0
      ? job.elapsedS
      : typeof wallMs === 'number'
        ? wallMs / 1000
        : job.status === 'in_progress'
          ? 0
          : undefined;
  if (job.status === 'in_progress' && job.elapsedUpdatedAt)
    elapsed = job.elapsedS + Math.max(0, (clock - job.elapsedUpdatedAt) / 1000);
  const media =
    job.status === 'completed' && job.telaJobId ? (
      <JobMedia job={job} directory={directory} onUse={onUsePicture} />
    ) : null;
  return (
    <article className="panel job-card">
      {videoStage && (
        <div className="video-stage">
          {media}
          {showPreview &&
            job.status === 'in_progress' &&
            job.telaJobId &&
            job.livePreview?.available === true && (
              <VideoPreview
                key={job.localId + '/' + job.telaJobId}
                id={job.telaJobId}
                meta={job.livePreview}
                totalFrames={job.result?.frames || job.params.frames}
              />
            )}
          <PreviewPlaceholder />
        </div>
      )}
      <div className="section-title">
        <span className={`job-status ${job.status}`}>
          {upscaling
            ? tr('upscaling')
            : job.status === 'in_progress'
              ? still
                ? tr('generating')
                : generationStage(job.progress, job.params.steps, job)
              : statusNames()[job.status]}
        </span>
        <small>{new Date(job.createdAt).toLocaleString(locale())}</small>
      </div>
      <div className="job-duration">
        {job.status === 'in_progress' ? (
          <>
            <span>
              {tr('elapsed')}
              {formatSeconds(elapsed)}
            </span>
            {!still && !upscaling && (
              <span title={tr('etaTip')}>
                {tr('eta')}
                {formatSeconds(remainingSeconds(elapsed ?? 0, job.progress))}
              </span>
            )}
          </>
        ) : job.status === 'completed' ? (
          <span>
            {tr('total')}
            {formatSeconds(elapsed)}
          </span>
        ) : job.status === 'failed' ? (
          <span>
            {tr('runtimeTime')}
            {formatSeconds(elapsed)}
          </span>
        ) : busy && job.status === 'submitting' ? (
          <span>
            <span className="status-dot loading" aria-hidden="true" />
            {tr('starting')}
          </span>
        ) : (
          <span>{tr('waitingJob')}</span>
        )}
      </div>
      {!videoStage && media}
      {job.status === 'in_progress' && (
        <div className="job-progress">
          {(upscaling && job.progress === 99) || still ? (
            <progress aria-label={tr(still ? 'generating' : 'upscaling')} />
          ) : (
            <>
              <progress max="100" value={job.progress} />
              <span>{Math.round(job.progress)}%</span>
            </>
          )}
        </div>
      )}
      {isSavingJob(job) && <p className="hint">{tr('savingAuto')}</p>}
      {job.saveError && (
        <p className="inline-warning">
          {tr('saveFailed')} {localizeError(job.saveError)}
        </p>
      )}
      {job.error && <p className="inline-warning">{localizeError(job.error)}</p>}
      <p className="job-prompt">{job.prompt}</p>
      <div className="job-meta">
        {job.params.mode && <span>{job.params.mode}</span>}
        <span>
          {job.params.size} {!still && '· ' + job.params.frames + 'f'}
          {job.params.upscale &&
            ' → ' + upscaleSize(job.params.size, job.params.upscale.scale) + ' px'}
        </span>
        <span>
          seed {job.params.seed}
          {job.params.seed === 0 && tr('unreproducible')}
        </span>
        {job.params.steps != null && (
          <span title={job.params.advanced?.knots}>
            {job.params.steps} steps{job.params.advanced?.knots && ' · knots'}
          </span>
        )}
        <span>{job.preset?.label || job.presetName}</span>
      </div>
      {timings.length > 0 && (
        <details>
          <summary>{tr('timings')}</summary>
          <div className="timings">
            {timings.map(([label, value]) => (
              <span key={label}>
                {label} <b>{value}</b>
              </span>
            ))}
          </div>
        </details>
      )}
      <div className="toolbar">
        <button disabled={!canRestore} onClick={() => restore(job)}>
          {tr('restore')}
        </button>
        <button
          disabled={!canReplay || job.params.seed === 0}
          title={job.params.seed === 0 ? seedWarning() : undefined}
          onClick={() => void submit(job)}
        >
          {tr('rerun')}
        </button>
        {job.status === 'completed' && (
          <>
            <button
              disabled={saving === job.localId || isSavingJob(job)}
              onClick={() => void save(job)}
            >
              {saving === job.localId ? tr('saving') : tr('save')}
            </button>
            {metadata}
          </>
        )}
        {isCancellableJob(job) && (
          <button
            className="danger"
            onClick={() =>
              api
                .cancelQueued(job.localId)
                .then(() => notify(tr('abortRequested')))
                .catch((e) => notify(errorMessage(e)))
            }
          >
            {job.status === 'queued' ? tr('cancelQueue') : tr('abort')}
          </button>
        )}
      </div>
      {job.savedPath && <small className="saved">{tr('savedMark')}</small>}
      <details>
        <summary>{tr('parameters')}</summary>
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
        <summary>{tr('request')}</summary>
        {job.requestParameters ? (
          <pre>{JSON.stringify(job.requestParameters, null, 2)}</pre>
        ) : (
          <p className="hint">{tr('noRequest')}</p>
        )}
      </details>
    </article>
  );
}
