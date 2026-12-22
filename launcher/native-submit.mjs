import { referenceBody } from './reference-body.mjs';

export async function submitNative(
  { nativeRequest, nativeFetch, userDir, telaFork },
  payload,
  signal,
  kind,
) {
  const video = kind === 'video';
  if (telaFork && video && payload.preview === 'vae:fps=6')
    payload = { ...payload, preview_frames: 6 };
  const edit = payload.refs.length > 0;
  if (video && !edit) return nativeRequest('/v1/videos', 'POST', payload);
  const start = Date.now();
  const route = video ? '/v1/videos' : '/v1/images/' + (edit ? 'edits' : 'generations');
  const request = edit ? await referenceBody(userDir, payload, kind) : null;
  const response = await nativeFetch(route, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(request && { 'Content-Length': String(request.length) }),
    },
    body: request ? request.stream() : JSON.stringify({ ...payload, refs: undefined }),
    duplex: 'half',
    signal: video ? AbortSignal.timeout(30000) : signal,
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error?.message || value.error || 'Generation failed');
  if (video) return value;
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
