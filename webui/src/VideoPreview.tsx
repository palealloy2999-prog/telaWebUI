import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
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

export function VideoPreview({ id, meta }: { id: string; meta: VideoPreviewMeta }) {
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
  const image = useRef<HTMLImageElement>(null);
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
    if (!image.current || !count || count < 2) return;
    const { frames, duration } = stripAnimation(count, fps);
    const animation = image.current.animate(frames, { duration, iterations: Infinity });
    return () => animation.cancel();
  }, [count, fps]);
  if (!current) return null;
  const { frame } = current;
  if (frame.single) return <PreviewSequence items={items} onError={clear} />;
  return (
    <div className="video-preview">
      <div
        style={{
          overflow: 'hidden',
          maxWidth: `calc(100cqh * ${frame.frame_width / frame.frame_height})`,
          aspectRatio: frame.frame_width + ' / ' + frame.frame_height,
        }}
      >
        <img
          ref={image}
          src={current.url}
          alt={tr('videoPreview')}
          style={{ display: 'block', maxWidth: 'none', width: frame.frame_count * 100 + '%' }}
          onError={clear}
        />
      </div>
      {frame.source && <small>{tr(frame.source === 'vae' ? 'previewVae' : 'previewLinear')}</small>}
    </div>
  );
}
