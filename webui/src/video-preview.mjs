export function withVideoPreview(payload, kind, enabled) {
  return kind === 'video' && enabled ? { ...payload, preview: 'vae:fps=6' } : payload;
}

// One mounted player owns these URLs. No image data enters the job store.
export function createPreviewBuffer() {
  const items = [];
  const byteLimit = 8 * 1024 * 1024;
  let bytes = 0;
  function discardOldest() {
    const item = items.shift();
    bytes -= item.size;
    URL.revokeObjectURL(item.url);
  }
  function clear() {
    while (items.length) discardOldest();
    return [];
  }
  function append({ frame, blob }) {
    // A native strip already contains its own animation and replaces all prior frames.
    if (!frame.single || !items[0]?.frame.single) clear();
    if (frame.single && blob.size > byteLimit) return items.slice();
    while (items.length && (items.length >= 8 || bytes + blob.size > byteLimit)) discardOldest();
    items.push({ frame, size: blob.size, url: URL.createObjectURL(blob) });
    bytes += blob.size;
    return items.slice();
  }
  return { append, clear };
}

// Map the first and last preview samples to the endpoints of the output clip.
export function stripAnimation(count, fps, totalFrames = count) {
  const frames = Array.from({ length: count }, (_, index) => ({
    offset: index / count,
    '--preview-frame': String(index + 1),
    '--output-frame': String(1 + Math.round((index * (totalFrames - 1)) / Math.max(1, count - 1))),
    easing: 'steps(1, end)',
  }));
  return {
    frames: frames.concat({ ...frames[0], offset: 1, easing: 'linear' }),
    duration: (1000 * count) / (fps || 1),
  };
}

// A request belongs to one mounted job and revision. Aborting also invalidates
// responses that have reached the browser but are still reading their body.
export async function fetchPreview(id, meta, signal, request = fetch) {
  if (meta.available !== true || !Number.isSafeInteger(meta.revision)) return;
  const response = await request('/tela/v1/videos/' + encodeURIComponent(id) + '/preview', {
    cache: 'no-store',
    signal,
  });
  if (signal.aborted) return;
  if (response.status === 404) {
    const error = await response.json().catch(() => null);
    if (error?.error?.code === 'preview_not_ready') return;
    return null;
  }
  if (!response.ok) return;
  const blob = await response.blob();
  if (signal.aborted || blob.type !== 'image/png') return;
  let frame = meta;
  // Official 0.5.26 returns one PNG and does not identify the decoder.
  const seq = response.headers.get('X-Tela-Preview-Seq');
  if (seq !== null && Number(seq) !== meta.revision) return;
  if (meta.single) {
    const index = response.headers.get('X-Tela-Preview-Step');
    const steps = Number(response.headers.get('X-Tela-Preview-Steps'));
    if (
      !seq ||
      !index ||
      !Number.isSafeInteger(steps) ||
      steps < 1 ||
      !Number.isSafeInteger(Number(index)) ||
      Number(index) < 0 ||
      Number(index) >= steps
    )
      return;
    frame = {
      ...meta,
      source: undefined,
      frame_count: 1,
      fps: 0,
      // The C API uses a zero-based step. Decode completion can reset it to zero.
      step: Number(index) + 1,
      steps,
    };
  } else if (!(meta.frame_width > 0 && meta.frame_height > 0)) return;
  if (
    !Number.isSafeInteger(frame.frame_count) ||
    frame.frame_count < 1 ||
    frame.frame_count > 16384 ||
    !Number.isFinite(frame.fps) ||
    frame.fps < 0 ||
    (!meta.single && !['vae', 'linear'].includes(frame.source))
  )
    return;
  return { frame, blob };
}
