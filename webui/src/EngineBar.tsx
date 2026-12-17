import { isActiveJob, isRunningJob, isPendingJob } from '../../shared/job-state.mjs';
import { errorMessage } from './ui-utils';
import { version as webuiVersion } from '../package.json';
import { useState } from 'react';
import { tr } from './i18n.mjs';
import { api } from './api';
import { useLauncherLogs } from './useLauncherPolling';
import type { JobRecord, LauncherStatus, Health } from './types';

export function EngineBar({
  engineState,
  status,
  health,
  jobs,
  llmBusy,
  stoppingLlm,
  stopLlm,
  switching,
  canStart,
  start,
  setStatus,
  notify,
}: {
  engineState: string;
  status?: LauncherStatus;
  health?: Health;
  jobs: JobRecord[];
  llmBusy: boolean;
  stoppingLlm: boolean;
  stopLlm: () => Promise<void>;
  switching: boolean;
  canStart: boolean;
  start: () => Promise<void>;
  setStatus: (s: LauncherStatus) => void;
  notify: (s: string) => void;
}) {
  const [showLogs, setShowLogs] = useState(false);
  const logs = useLauncherLogs(showLogs);
  return (
    <footer className="engine-bar">
      <div className="engine-overview">
        <div>
          <span className={`status-dot ${engineState}`} />
          <strong>
            {engineState === 'loading' ? 'Loading' : engineState === 'online' ? 'Ready' : 'Offline'}
          </strong>
          <span>{health?.gpu || 'tela engine'}</span>
          <span>
            Queue {jobs.filter((j) => j.status === 'queued').length} · Active{' '}
            {jobs.filter(isRunningJob).length}
          </span>
          <span>
            {health?.version ? `tela v${health.version} / ` : ''}telaWebUI v{webuiVersion}
          </span>
        </div>
        <div className="toolbar">
          <button
            disabled={!health?.ready || jobs.some(isActiveJob) || llmBusy}
            onClick={() =>
              api
                .free()
                .then(() => notify(tr('releaseRequested')))
                .catch((e) => notify(errorMessage(e)))
            }
          >
            {tr('release')}
          </button>
          <button
            disabled={stoppingLlm || (!status?.llm?.running && !llmBusy)}
            onClick={() => void stopLlm()}
          >
            {tr('stopLlama')}
          </button>
          <button
            disabled={
              llmBusy ||
              status?.external ||
              status?.busy ||
              switching ||
              (!status?.running && !canStart) ||
              jobs.some(isPendingJob)
            }
            onClick={() => {
              if (status?.running) {
                if (confirm(tr('stopConfirm')))
                  api
                    .stop(true)
                    .then(setStatus)
                    .catch((e) => notify(errorMessage(e)));
              } else {
                start().catch((e) => notify(errorMessage(e)));
              }
            }}
          >
            {status?.running ? tr('stop') : tr('start')}
          </button>
          <button onClick={() => setShowLogs(!showLogs)}>
            {tr('logs')} {showLogs ? '▾' : '▴'}
          </button>
        </div>
      </div>
      {showLogs && <pre className="logs">{logs.join('\n') || tr('noLogs')}</pre>}
    </footer>
  );
}
