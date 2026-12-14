import { tr } from './i18n.mjs';
import { useEffect, useState } from 'react';
import { api } from './api';
import type { JobRecord } from './types';
import type { SaveDirectory } from './storage';

export function JobVideo({ job, directory }: { job: JobRecord; directory?: SaveDirectory }) {
  const temporary = job.telaJobId && job.temporaryAvailable ? api.content(job.telaJobId) : '';
  const [src, setSrc] = useState(temporary);
  const [unavailable, setUnavailable] = useState(false);
  const [retry, setRetry] = useState(0);
  const savedInBrowser = !!job.savedPath && !/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(job.savedPath);
  useEffect(() => {
    let live = true;
    let objectUrl: string | undefined;
    setUnavailable(false);
    setSrc(job.savedPath && !savedInBrowser ? api.savedContent(job.localId) : temporary);
    if (savedInBrowser && directory) {
      void (async () => {
        if ((await directory.queryPermission({ mode: 'read' })) !== 'granted') return;
        const prefix = `${directory.name}/`;
        if (!job.savedPath?.startsWith(prefix)) return;
        const name = job.savedPath.slice(prefix.length);
        if (!name || /[\\/]/.test(name) || !name.toLowerCase().endsWith('.mp4')) return;
        const handle = await directory.getFileHandle(name, { create: false });
        if (!handle.getFile) return;
        const file = await handle.getFile();
        if (!live) return;
        objectUrl = URL.createObjectURL(file);
        setSrc(objectUrl);
        setUnavailable(false);
      })().catch(() => {
        /* The temporary source remains available as a fallback. */
      });
    }
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [job.localId, job.savedPath, temporary, savedInBrowser, directory, retry]);
  return (
    <>
      {src && !unavailable && (
        <video
          controls
          preload="metadata"
          src={src || undefined}
          onError={() => {
            if (temporary && src !== temporary) setSrc(temporary);
            else setUnavailable(true);
          }}
        />
      )}
      {(unavailable || !src) && savedInBrowser && directory && (
        <p className="hint">
          {savedInBrowser && directory && (
            <button
              onClick={() => {
                void directory
                  .requestPermission({ mode: 'read' })
                  .then((permission) => {
                    if (permission === 'granted') setRetry((value) => value + 1);
                  })
                  .catch(() => {});
              }}
            >
              {tr('reloadVideo')}
            </button>
          )}
        </p>
      )}
    </>
  );
}
