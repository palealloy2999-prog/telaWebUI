import http from 'node:http';
import { InputError } from '../shared/input-error.mjs';
import { json } from './http.mjs';
// Resolve credentials and port at request time. A restarted process has a new key.
export function createNativeClient(endpoint) {
  function connection() {
    const { key, port } = endpoint();
    if (!key) throw new InputError('管理下のtelaが起動していません');
    return { port, headers: { 'X-API-Key': key } };
  }
  function nativeFetch(route, options = {}) {
    const { port, headers } = connection();
    return fetch('http://127.0.0.1:' + port + route, {
      ...options,
      redirect: 'error',
      headers: { ...options.headers, ...headers },
    });
  }
  function proxy(req, res, url) {
    const { port, headers } = connection();
    for (const key of [
      'content-type',
      'content-length',
      'range',
      'if-range',
      'accept',
      'last-event-id',
    ])
      if (req.headers[key] !== undefined) headers[key] = req.headers[key];
    const upstream = http.request(
      {
        host: '127.0.0.1',
        port,
        path: url.pathname.slice(5) + url.search,
        method: req.method,
        headers,
      },
      (reply) => {
        const safe = {};
        for (const name of [
          'content-type',
          'content-length',
          'content-range',
          'accept-ranges',
          'cache-control',
          'etag',
          'last-modified',
          'content-disposition',
          'x-tela-preview-seq',
          'x-tela-preview-step',
          'x-tela-preview-steps',
        ])
          if (reply.headers[name] !== undefined) safe[name] = reply.headers[name];
        res.writeHead(reply.statusCode, {
          ...safe,
          'Cross-Origin-Resource-Policy': 'same-origin',
          'X-Content-Type-Options': 'nosniff',
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders();
        reply.pipe(res);
        reply.on('error', () => res.destroy());
      },
    );
    upstream.setTimeout(0);
    upstream.on('error', (e) => {
      if (!res.headersSent)
        json(res, 503, {
          error: { message: `telaに接続できません: ${e.message}` },
        });
      else res.destroy();
    });
    req.on('aborted', () => upstream.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  }
  async function nativeRequest(route, method = 'GET', data) {
    const response = await nativeFetch(route, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(30000),
    });
    if (response.ok) return response.json();
    const value = await response.json().catch(() => null);
    throw Object.assign(
      new Error(value?.error?.message || value?.error || 'telaへの通信に失敗しました'),
      { status: response.status },
    );
  }
  return { nativeFetch, nativeRequest, proxy };
}
