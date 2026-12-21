import { recordKind } from '../../shared/workspace.mjs';
import { tr } from './i18n.mjs';
import { useEffect, useState } from 'react';
import { api } from './api';
import type { JobRecord } from './types';
import type { SaveDirectory } from './storage';

export function JobMedia({
  job,
  directory,
  onUse,
}: {
  job: JobRecord;
  directory?: SaveDirectory;
  onUse: (src: string, video: boolean, savedPath?: string) => void;
}) {
  const image = recordKind(job) === 'image';
  const native = job.telaJobId && job.temporaryAvailable ? api.content(job.telaJobId, image) : '';
  const temporary = !image && job.managed ? api.temporaryVideo(job.localId) : native;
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
        if (!name || /[\\/]/.test(name) || !name.toLowerCase().endsWith(image ? '.png' : '.mp4'))
          return;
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
  }, [image, job.localId, job.savedPath, temporary, savedInBrowser, directory, retry]);
  return (
    <>
      {image && src && !unavailable && (
        <>
          <a href={src} target="_blank" rel="noreferrer">
            <img
              className="image-result"
              src={src}
              alt={job.prompt}
              onError={() => {
                if (temporary && src !== temporary) setSrc(temporary);
                else setUnavailable(true);
              }}
            />
          </a>
          <div className="toolbar">
            <button onClick={() => onUse(src, false, job.savedPath)}>{tr('usePicture')}</button>
            <button onClick={() => onUse(src, true, job.savedPath)}>{tr('toVideo')}</button>
          </div>
        </>
      )}
      {!image && src && !unavailable && (
        <video
          controls
          preload="metadata"
          src={src || undefined}
          onError={() => {
            if (temporary && src !== temporary && src !== native) setSrc(temporary);
            else if (native && src !== native) setSrc(native);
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
              {tr(image ? 'reloadPicture' : 'reloadVideo')}
            </button>
          )}
        </p>
      )}
    </>
  );
}
