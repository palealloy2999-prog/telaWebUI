import { type CSSProperties, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { VideoPreviewMeta } from './types';
import { tr } from './i18n.mjs';
import { createPreviewBuffer, fetchPreview, stripAnimation } from './video-preview.mjs';

type PreviewImage = { frame: VideoPreviewMeta; url: string };

function PreviewSequence({ items, onError }: { items: PreviewImage[]; onError: () => void }) {
  const stack = useRef<HTMLDivElement>(null);
  const position = useRef(0);
  useLayoutEffect(() => {
    const count = items.length;
    if (!stack.current || count < 2) return;
    const duration = count * 250;
    // All images share one rectangle. Switch visibility on the same timeline.
    const animations = Array.from(stack.current.querySelectorAll('img'), (image, index) => {
      const frames = Array.from({ length: count + 1 }, (_, tick) => ({
        opacity: tick % count === index ? 1 : 0,
        easing: 'steps(1, end)',
      }));
      const animation = image.animate(frames, { duration, iterations: Infinity });
      animation.currentTime = position.current % duration;
      return animation;
    });
    return () => {
      position.current = Number(animations[0].currentTime ?? 0) % duration;
      animations.forEach((animation) => animation.cancel());
    };
  }, [items]);
  return (
    <div ref={stack} className="video-preview preview-sequence">
      {items.map(({ url }) => (
        <img key={url} src={url} alt={tr('videoPreview')} onError={onError} />
      ))}
    </div>
  );
}

export function VideoPreview({
  id,
  meta,
  totalFrames,
}: {
  id: string;
  meta: VideoPreviewMeta;
  totalFrames: number;
}) {
  const [buffer] = useState(createPreviewBuffer);
  const [items, setItems] = useState<PreviewImage[]>([]);
  const current = items.at(-1);
  const clear = () => setItems(buffer.clear());
  useLayoutEffect(
    () => () => {
      buffer.clear();
    },
    [buffer],
  );
  const player = useRef<HTMLDivElement>(null);
  const { revision } = meta;
  const readMeta = useEffectEvent(() => meta);
  useLayoutEffect(() => {
    const controller = new AbortController();
    void fetchPreview(id, readMeta(), controller.signal)
      .then((result) => {
        if (controller.signal.aborted || result === undefined) return;
        setItems(result ? buffer.append(result) : buffer.clear());
      })
      .catch(() => {});
    return () => controller.abort();
  }, [id, revision, buffer]);

  // Keep the playback position when a new step replaces a strip of the same format.
  const count = current?.frame.frame_count;
  const fps = current?.frame.fps;
  useLayoutEffect(() => {
    if (!player.current || !count || count < 2) return;
    const { frames, duration } = stripAnimation(count, fps, totalFrames);
    const animation = player.current.animate(frames, { duration, iterations: Infinity });
    return () => animation.cancel();
  }, [count, fps, totalFrames]);
  if (!current) return null;
  const { frame } = current;
  if (frame.single) return <PreviewSequence items={items} onError={clear} />;
  return (
    <div
      ref={player}
      className="video-preview preview-strip"
      style={
        { '--preview-count': frame.frame_count, '--output-count': totalFrames } as CSSProperties
      }
    >
      <div
        style={{
          overflow: 'hidden',
          maxWidth: `calc(100cqh * ${frame.frame_width / frame.frame_height})`,
          aspectRatio: frame.frame_width + ' / ' + frame.frame_height,
        }}
      >
        <img
          src={current.url}
          alt={tr('videoPreview')}
          style={{ display: 'block', maxWidth: 'none', width: frame.frame_count * 100 + '%' }}
          onError={clear}
        />
      </div>
      {frame.source === 'linear' && <small>{tr('previewLinear')}</small>}
      {frame.frame_count > 1 && (
        <>
          <small className="preview-position" aria-hidden="true">
            <span /> / {totalFrames} f
          </small>
          <div className="preview-timeline" aria-hidden="true" />
        </>
      )}
    </div>
  );
}
