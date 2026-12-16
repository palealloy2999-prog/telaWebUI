import { useStore } from 'zustand';
import { uiFetch } from './session';
import { Help } from './Help';
import { tr } from './i18n.mjs';
import { useEffect, useEffectEvent, useRef } from 'react';
import { pastedMedia, referenceKind } from './clipboard';
import { modeRefs, numbered } from './request.mjs';
import { workspaceStores } from './store';
import type { RefItem } from './types';
const probes = new WeakMap<File, Promise<boolean | null>>();
function probe(file: File) {
  let promise = probes.get(file);
  if (!promise) {
    promise = uiFetch('/launcher/probe-audio', { method: 'POST', body: file })
      .then(async (response) => {
        if (!response.ok) return null;
        const result = await response.json();
        return typeof result.hasAudio === 'boolean' ? (result.hasAudio as boolean) : null;
      })
      .catch(() => null);
    probes.set(file, promise);
  }
  return promise;
}
export function References({
  notify,
  active = true,
  image = false,
}: {
  notify: (s: string) => void;
  active?: boolean;
  image?: boolean;
}) {
  const { references, form } = workspaceStores(image);
  const { items, set } = useStore(references),
    { params, setParams } = useStore(form);
  const dragging = useRef<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  function remove(id: string) {
    const item = items.find((r) => r.id === id);
    if (item) URL.revokeObjectURL(item.thumbUrl);
    set(items.filter((r) => r.id !== id));
  }
  async function add(files: FileList | File[]) {
    const added: RefItem[] = [];
    for (const file of Array.from(files)) {
      const kind = referenceKind(file);
      if (!kind || (image && kind !== 'picture')) {
        notify(tr('badFile', file.name));
        continue;
      }
      const ref: RefItem = {
        id: crypto.randomUUID(),
        file,
        kind,
        name: file.name,
        enabled: true,
        thumbUrl: URL.createObjectURL(file),
      };
      added.push(ref);
      const media = kind === 'picture' ? new Image() : document.createElement(kind);
      const update = () => {
        const dimensions =
          media instanceof HTMLImageElement
            ? { width: media.naturalWidth, height: media.naturalHeight }
            : media instanceof HTMLVideoElement
              ? { width: media.videoWidth, height: media.videoHeight, durationS: media.duration }
              : { durationS: (media as HTMLAudioElement).duration };
        references
          .getState()
          .set(
            references.getState().items.map((r) => (r.id === ref.id ? { ...r, ...dimensions } : r)),
          );
        if (media instanceof HTMLMediaElement) {
          media.removeAttribute('src');
          media.load();
        }
      };
      if (media instanceof HTMLImageElement) media.onload = update;
      else {
        media.preload = 'metadata';
        media.onloadedmetadata = update;
      }
      media.src = ref.thumbUrl;
    }
    set([...references.getState().items, ...added]);
  }
  const onFiles = useEffectEvent(add);
  useEffect(() => {
    if (!active) return;
    const over = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      void onFiles(event.dataTransfer.files);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [active]);
  useEffect(() => {
    if (params.audio === 'none' || (params.mode ?? 'Ref2VA') !== 'Ref2VA') return;
    // Probe one file at a time even when a whole group is dropped or restored.
    const item = items.find((r) => r.enabled && r.kind === 'video' && r.hasAudio === undefined);
    if (!item) return;
    let live = true;
    void probe(item.file).then((hasAudio) => {
      if (!live) return;
      const current = references.getState();
      if (current.items.some((r) => r.file === item.file && r.hasAudio === undefined))
        current.set(current.items.map((r) => (r.file === item.file ? { ...r, hasAudio } : r)));
    });
    return () => {
      live = false;
    };
  }, [items, params.audio, params.mode, references]);
  const selected = modeRefs(items, params.mode, params.audio, params.frames);
  return (
    <aside className="panel references">
      <div className="section-title">
        <h2>
          <Help topic={image ? 'imageMedia' : 'media'}>{tr(image ? 'imageMedia' : 'media')}</Help>
        </h2>
        <span className="counter">{selected.filter((r: RefItem) => r.enabled).length} active</span>
      </div>
      <div
        className="dropzone"
        tabIndex={0}
        aria-label={tr('drop')}
        onPointerDown={(event) => {
          if (event.target instanceof Element && event.target.closest('button, input')) return;
          event.currentTarget.focus();
        }}
        onPaste={(event) => {
          if (!active || event.defaultPrevented || document.activeElement !== event.currentTarget)
            return;
          const files = pastedMedia(event.clipboardData);
          if (!files.length) return;
          event.preventDefault();
          void add(files);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (e.dataTransfer.files.length) void add(e.dataTransfer.files);
        }}
      >
        <span className="drop-symbol">＋</span>
        <button onClick={() => input.current?.click()}>{tr('choose')}</button>
        <input
          ref={input}
          type="file"
          multiple
          accept={image ? 'image/png,image/jpeg,image/webp,image/bmp' : 'image/*,video/*,audio/*'}
          hidden
          onChange={(e) => {
            if (e.target.files) void add(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      <div className="toolbar">
        <button onClick={() => set(items.map((r) => ({ ...r, enabled: true })))}>
          {tr('enable')}
        </button>
        <button onClick={() => set(items.map((r) => ({ ...r, enabled: false })))}>
          {tr('disable')}
        </button>
        <button
          onClick={() => {
            items.filter((r) => !r.enabled).forEach((r) => URL.revokeObjectURL(r.thumbUrl));
            set(items.filter((r) => r.enabled));
          }}
        >
          {tr('removeDisabled')}
        </button>
      </div>
      <div className="ref-list">
        {numbered(selected, params).map(
          (
            r: RefItem & { token: string; role: string; audioToken: string; uncertain: boolean },
          ) => (
            <article
              key={r.id}
              className={`ref-card ${r.enabled ? '' : 'muted'}`}
              draggable
              onDragStart={(e) => {
                dragging.current = r.id;
                e.dataTransfer.setData('text/plain', r.id);
              }}
              onDragEnd={() => {
                dragging.current = null;
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files.length) return;
                const from = items.findIndex((v) => v.id === dragging.current),
                  to = items.findIndex((v) => v.id === r.id);
                if (from < 0 || to < 0) return;
                const next = [...items];
                next.splice(to, 0, next.splice(from, 1)[0]);
                set(next);
              }}
            >
              <div className="ref-preview">
                {r.kind === 'picture' ? (
                  <img src={r.thumbUrl} alt={r.name} />
                ) : r.kind === 'video' ? (
                  <video src={r.thumbUrl} muted preload="metadata" />
                ) : (
                  <span>♫</span>
                )}
              </div>
              <div className="ref-info">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={items.find((item) => item.id === r.id)?.enabled ?? false}
                    onChange={() =>
                      set(items.map((v) => (v.id === r.id ? { ...v, enabled: !v.enabled } : v)))
                    }
                  />
                  <code>
                    {r.role === '対象外' ? tr('excluded') : r.role || r.token || r.kind}
                    {r.audioToken && ' ' + r.audioToken}
                    {r.uncertain && tr('uncertain')}
                  </code>
                </label>
                <span className="filename" title={r.name}>
                  {r.name}
                </span>
                <small>
                  {r.width ? `${r.width} × ${r.height}` : r.kind}
                  {r.durationS ? ` · ${r.durationS.toFixed(1)}s` : ''}
                </small>
              </div>
              <button
                className="icon"
                aria-label={tr('removeFile', r.name)}
                onClick={() => remove(r.id)}
              >
                ×
              </button>
            </article>
          ),
        )}
      </div>
      {!items.length && (!params.mode || params.mode === 'Ref2VA') && (
        <p className="hint">{tr('tokensHint')}</p>
      )}
      <details>
        <summary>
          <Help topic="refSize">{tr('refSize')}</Help>
        </summary>
        {(['sheetMegapixels', 'guideMegapixels'] as const)
          .filter((key) => !image || key === 'sheetMegapixels')
          .map((key, i) => (
            <label key={key}>
              <Help topic={i ? 'videoMpx' : 'imageMpx'}>{i ? tr('videoMpx') : tr('imageMpx')}</Help>
              <input
                type="number"
                min="0.01"
                step="0.01"
                placeholder={tr('serverDefault')}
                value={params[key] ?? ''}
                onChange={(e) =>
                  setParams({
                    ...params,
                    [key]: e.target.value === '' ? undefined : Number(e.target.value),
                  })
                }
              />
            </label>
          ))}
      </details>
      <p className="hint">{tr('refHint')}</p>
    </aside>
  );
}
