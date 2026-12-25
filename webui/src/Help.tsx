import { useId, useState, useRef, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { helpText } from './i18n.mjs';

export function Help({
  topic,
  children,
  showQuestion = false,
}: {
  topic: Parameters<typeof helpText>[0];
  children?: string;
  showQuestion?: boolean;
}) {
  const icon = children === undefined;
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const text = helpText(topic);
  useLayoutEffect(() => {
    if (!open) return;
    function place() {
      const box = anchor.current?.getBoundingClientRect();
      const tip = bubble.current;
      if (!box || !tip) return;
      tip.style.left =
        Math.max(8, Math.min(box.left, window.innerWidth - tip.offsetWidth - 12)) + 'px';
      tip.style.top =
        (box.bottom + tip.offsetHeight + 12 < window.innerHeight
          ? box.bottom + 6
          : box.top - tip.offsetHeight - 6) + 'px';
    }
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, text]);
  return (
    <span
      className={icon ? 'field-help' : 'heading-help'}
      ref={anchor}
      tabIndex={0}
      role={icon ? 'img' : undefined}
      aria-label={icon ? '?' : undefined}
      aria-describedby={open ? id : undefined}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onClick={(e) => {
        if (!icon) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false);
      }}
    >
      {children ?? '?'}
      {showQuestion && children && (
        <span className="field-help" aria-hidden="true">
          ?
        </span>
      )}
      {open &&
        createPortal(
          <span ref={bubble} role="tooltip" id={id} className="field-tooltip">
            {text}
          </span>,
          document.body,
        )}
    </span>
  );
}
