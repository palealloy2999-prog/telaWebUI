import { useRef } from 'react';
import { numbered } from './request.mjs';
import { useForm, useRefs } from './store';
import type { RefItem, RefKind } from './types';

const infer = (file: File): RefKind | undefined => {
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp)$/i.test(file.name))
    return 'picture';
  if (file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv)$/i.test(file.name)) return 'video';
  if (file.type.startsWith('audio/') || /\.(wav|mp3|flac|ogg|m4a)$/i.test(file.name))
    return 'audio';
};
export function References({ notify }: { notify: (s: string) => void }) {
  const { items, set } = useRefs(),
    { params, setParams } = useForm();
  const dragging = useRef<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  function remove(id: string) {
    const item = items.find((r) => r.id === id);
    if (item) URL.revokeObjectURL(item.thumbUrl);
    set(items.filter((r) => r.id !== id));
  }
  function add(files: FileList | File[]) {
    const added: RefItem[] = [];
    for (const file of Array.from(files)) {
      const kind = infer(file);
      if (!kind) {
        notify(`未対応の形式: ${file.name}`);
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
        useRefs
          .getState()
          .set(
            useRefs.getState().items.map((r) => (r.id === ref.id ? { ...r, ...dimensions } : r)),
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
    set([...useRefs.getState().items, ...added]);
  }
  return (
    <aside className="panel references">
      <div className="section-title">
        <h2>参照メディア</h2>
        <span className="counter">{items.filter((r) => r.enabled).length} active</span>
      </div>
      <div
        className="dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files.length) add(e.dataTransfer.files);
        }}
      >
        <span className="drop-symbol">＋</span>
        <strong>ここへドロップ</strong>
        <small>画像・動画・音声</small>
        <button onClick={() => input.current?.click()}>ファイルを選択</button>
        <input
          ref={input}
          type="file"
          multiple
          accept="image/*,video/*,audio/*"
          hidden
          onChange={(e) => {
            if (e.target.files) add(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      <div className="toolbar">
        <button onClick={() => set(items.map((r) => ({ ...r, enabled: true })))}>全有効</button>
        <button onClick={() => set(items.map((r) => ({ ...r, enabled: false })))}>全無効</button>
        <button
          onClick={() => {
            items.filter((r) => !r.enabled).forEach((r) => URL.revokeObjectURL(r.thumbUrl));
            set(items.filter((r) => r.enabled));
          }}
        >
          無効を削除
        </button>
      </div>
      <div className="ref-list">
        {numbered(items).map((r: RefItem & { token: string }) => (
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
                  checked={r.enabled}
                  onChange={() =>
                    set(items.map((v) => (v.id === r.id ? { ...v, enabled: !v.enabled } : v)))
                  }
                />
                <code>{r.token || r.kind}</code>
              </label>
              <span className="filename" title={r.name}>
                {r.name}
              </span>
              <small>
                {r.width ? `${r.width} × ${r.height}` : r.kind}
                {r.durationS ? ` · ${r.durationS.toFixed(1)}s` : ''}
              </small>
            </div>
            <button className="icon" aria-label={`${r.name}を削除`} onClick={() => remove(r.id)}>
              ×
            </button>
          </article>
        ))}
      </div>
      {!items.length && (
        <p className="hint">参照を有効にすると、プロンプト用の番号が表示されます。</p>
      )}
      <details>
        <summary>参照の解像度</summary>
        {(['sheetMegapixels', 'guideMegapixels'] as const).map((key, i) => (
          <label key={key}>
            {i ? '動画 guide-megapixels' : '画像 sheet-megapixels'}
            <input
              type="number"
              min="0.01"
              step="0.01"
              placeholder="サーバ既定"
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
      <p className="hint">生成時に参照ファイルも保存し、リロード時に復元します。</p>
    </aside>
  );
}
