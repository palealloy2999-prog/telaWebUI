import { SectionTitle } from './SettingsHeading';
import { tr } from './i18n.mjs';
import { useEffect, useState } from 'react';
import type { HistoryLimits } from './types';

import { request } from './api';
export function HistorySettings({
  limits,
  onLimitsSaved,
  notify,
  dirtyChange,
  working,
  run,
}: {
  dirtyChange: (value: boolean) => void;
  working: boolean;
  run: (task: () => Promise<void>) => Promise<void>;
  notify: (s: string) => void;
  limits: HistoryLimits;
  onLimitsSaved: (limits: HistoryLimits) => void;
}) {
  const [counts, setCounts] = useState({
    video: String(limits.video),
    image: String(limits.image),
  });
  useEffect(
    () => setCounts({ video: String(limits.video), image: String(limits.image) }),
    [limits],
  );
  const limitsDirty =
    counts.video !== String(limits.video) || counts.image !== String(limits.image);
  useEffect(() => dirtyChange(limitsDirty), [dirtyChange, limitsDirty]);
  async function saveLimits() {
    if (
      !Object.values(counts).every(
        (value) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)),
      )
    )
      throw new Error(tr('historyLimitError'));
    const next = await request<HistoryLimits>('/launcher/history-limits', 'PUT', {
      video: Number(counts.video),
      image: Number(counts.image),
    });
    onLimitsSaved(next);
    notify(tr('saved'));
  }
  return (
    <section className="panel history-settings">
      <SectionTitle title={tr('historySettings')}>
        {limitsDirty && <span className="badge">{tr('unsaved')}</span>}
      </SectionTitle>
      <div className="two-col">
        {(['video', 'image'] as const).map((kind) => (
          <div key={kind}>
            <h3>
              <label htmlFor={'history-' + kind}>
                {kind === 'image' ? tr('imageHistoryLimit') : tr('videoHistoryLimit')}
              </label>
            </h3>
            <input
              id={'history-' + kind}
              type="number"
              min={0}
              step={1}
              value={counts[kind]}
              disabled={working}
              onChange={(e) => setCounts({ ...counts, [kind]: e.target.value })}
            />
          </div>
        ))}
      </div>
      <p className="hint">{tr('historyLimitHint')}</p>
      <div className="toolbar actions">
        <button
          className="primary"
          disabled={!limitsDirty || working}
          onClick={() => void run(saveLimits)}
        >
          {tr('save')}
        </button>
      </div>
    </section>
  );
}
