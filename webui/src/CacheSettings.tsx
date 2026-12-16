import { useEffect, useState } from 'react';
import { SectionTitle } from './SettingsHeading';
import { Help } from './Help';
import { request } from './api';
import { tr } from './i18n.mjs';
import type { LauncherStatus } from './types';

const labels = { tmp: 'cacheTmp', prompts: 'cachePrompts', weights: 'cacheWeights' } as const;
type Group = keyof typeof labels;
type Usage = Record<Group, number>;
const endpoint = '/launcher/cache';

function size(bytes: number) {
  if (!bytes) return '0 B';
  const index = Math.min(3, Math.floor(Math.log2(bytes) / 10));
  return (bytes / 1024 ** index).toFixed(index ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB'][index];
}

export function CacheSettings({
  active,
  status,
  notify,
}: {
  active: boolean;
  status?: LauncherStatus;
  notify: (message: string) => void;
}) {
  const [usage, setUsage] = useState<Usage>();
  const [pending, setPending] = useState(false);
  const [revision, refresh] = useState(0);
  const locked = !status || status.running || status.external || status.busy;
  useEffect(() => {
    if (!active || pending) return;
    let live = true;
    request<Usage>(endpoint)
      .then((data) => {
        if (live) setUsage(data);
      })
      .catch((error) => {
        if (live) notify(error.message);
      });
    return () => {
      live = false;
    };
  }, [active, locked, revision, pending, notify]);
  async function clear(scope: Group | 'all' | 'references') {
    const message =
      scope === 'references'
        ? tr('cacheConfirmRefs')
        : scope === 'all'
          ? tr('cacheConfirmAll')
          : tr('cacheConfirm', tr(labels[scope]));
    if (locked || pending || !window.confirm(message)) return;
    setPending(true);
    try {
      if (scope === 'references') {
        const { removed } = await request<{ removed: number }>(endpoint, 'DELETE', { scope });
        notify(tr('cacheRemovedRefs', removed));
        return;
      }
      const remaining = await request<Usage>(endpoint, 'DELETE', { scope });
      setUsage(remaining);
      notify(
        tr(
          (scope === 'all' ? Object.values(remaining).some(Boolean) : remaining[scope])
            ? 'cacheSkipped'
            : 'cacheDone',
        ),
      );
    } catch (error) {
      notify((error as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="panel">
      <SectionTitle title={tr('cacheTitle')}>
        <button disabled={pending} onClick={() => refresh((n) => n + 1)}>
          {tr('cacheRefresh')}
        </button>
      </SectionTitle>
      {(Object.keys(labels) as Group[]).map((key) => (
        <div key={key} className="cache-row">
          <h3>{tr(labels[key])}</h3>
          <Help topic={labels[key]} />
          <span className="cache-size">{usage ? size(usage[key]) : '—'}</span>
          <button
            className="danger"
            aria-label={tr('remove') + ' · ' + tr(labels[key])}
            disabled={locked || pending || !usage?.[key]}
            onClick={() => void clear(key)}
          >
            {tr('remove')}
          </button>
        </div>
      ))}
      <div className="toolbar actions">
        {locked && <span className="hint">{tr('cacheStop')}</span>}
        <button
          className="danger"
          disabled={locked || pending}
          onClick={() => void clear('references')}
        >
          {tr('cacheUnusedRefs')}
        </button>
        <button
          className="danger"
          disabled={locked || pending || !usage || !Object.values(usage).some(Boolean)}
          onClick={() => void clear('all')}
        >
          {tr('cacheAll')}
        </button>
      </div>
    </section>
  );
}
