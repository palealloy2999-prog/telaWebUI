export async function submitNative({ nativeRequest, nativeFetch }, payload, signal, kind) {
  if (kind === 'video') return nativeRequest('/v1/videos', 'POST', payload);
  const start = Date.now();
  const { refs = [], ...data } = payload;
  const edit = refs.length > 0;
  if (edit) data.image = refs;
  const response = await nativeFetch('/v1/images/' + (edit ? 'edits' : 'generations'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal,
  });
  const value = await response.json();
  if (!response.ok)
    throw new Error(value.error?.message || value.error || 'Image generation failed');
  // Never fetch an absolute URL supplied by a renderer.
  const id = /^\/v1\/images\/(img_[\w-]+)\/content$/.exec(
    new URL(value.data[0].url, 'http://localhost').pathname,
  )?.[1];
  if (!id) throw new Error('Invalid image result');
  return {
    id,
    status: 'completed',
    progress: 100,
    elapsed_s: (Date.now() - start) / 1000,
    size: value.size,
    frames: 1,
  };
}
