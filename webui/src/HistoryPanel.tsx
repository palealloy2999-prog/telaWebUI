import { tr } from './i18n.mjs';
import { Help } from './Help';
import { api } from './api';
import type { JobRecord } from './types';
import { chooseDirectory } from './storage';
import type { SaveDirectory } from './storage';
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Props = {
  image: boolean;
  historyJobs: JobRecord[];
  limit: number;
  renderJob: (job: JobRecord) => React.ReactNode;
  loaded: boolean;
  saveDirectory: string | undefined;
  directory: SaveDirectory | undefined;
  setDirectory: (dir: SaveDirectory) => void;
  setTab: (tab: string) => void;
  notify: (s: string) => void;
  autoSave: boolean;
  setAutoSave: (val: boolean) => void;
  embedMetadata: boolean;
  metadataCheckbox: () => React.ReactNode;
};
export function HistoryPanel({
  image,
  historyJobs,
  limit,
  renderJob,
  loaded,
  saveDirectory,
  directory,
  setDirectory,
  setTab,
  notify,
  autoSave,
  setAutoSave,
  embedMetadata,
  metadataCheckbox,
}: Props) {
  return (
    <section className="history">
      <div className="section-title">
        <div>
          <p className="eyebrow">YOUR CREATIONS</p>
          <h2>
            <Help topic="history">{tr('history')}</Help>{' '}
            <span className="counter">{historyJobs.length}</span>
          </h2>
        </div>
        <div className="toolbar">
          <button
            className="save-destination"
            title={saveDirectory ? tr('dirSettings') : tr('chooseDir')}
            onClick={() =>
              saveDirectory
                ? setTab('settings')
                : chooseDirectory(image)
                    .then((dir) => {
                      setDirectory(dir);
                      notify(tr('dirSaved'));
                    })
                    .catch((e) => notify(errorMessage(e)))
            }
          >
            {saveDirectory ? tr('dir') : directory ? tr('dirChange') : tr('dirSelect')}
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
            <Help topic="autoSave">{tr('autoSave')}</Help>
          </label>
          {metadataCheckbox()}
        </div>
      </div>
      {!loaded ? (
        <p>{tr('loadHistory')}</p>
      ) : !historyJobs.length ? (
        <div className="empty-state">
          <span>◇</span>
          <h3>{tr('emptyHistory')}</h3>
          <p>{limit ? tr('historyHint') : tr('historyDisabled')}</p>
        </div>
      ) : (
        <div className="job-grid">{historyJobs.map(renderJob)}</div>
      )}
    </section>
  );
}
