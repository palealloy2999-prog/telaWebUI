import { serverError } from '../shared/server-errors.mjs';
import { InputError } from '../shared/input-error.mjs';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { inside } from './core.mjs';
export const json = (res, status, body) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (status >= 400 && body?.error) {
    const detail = serverError(body.error?.message ?? body.error);
    if (detail) body = { ...body, ...detail };
  }
  res.end(JSON.stringify(body));
};
export async function body(req, limit = 2 * 1024 * 1024) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw new InputError('保存するデータが本文の上限を超えています');
    chunks.push(chunk);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new InputError('JSONの形式が不正です');
  }
  if (!value || typeof value !== 'object') throw new InputError('JSONの形式が不正です');
  return value;
}
export async function serveStatic(root, req, res, route) {
  const method = req.method;
  if (!['GET', 'HEAD'].includes(method)) return json(res, 405, { error: 'Methodを拒否' });
  const dist = path.join(root, 'dist');
  const target = path.resolve(dist, `.${decodeURIComponent(route)}`);
  if (!inside(dist, target)) return json(res, 403, { error: 'パスを拒否' });
  let file = target;
  try {
    if (!(await fs.stat(file)).isFile()) file = path.join(dist, 'index.html');
  } catch {
    file = path.join(dist, 'index.html');
  }
  if (!inside(await fs.realpath(dist), await fs.realpath(file)))
    return json(res, 403, { error: 'パスを拒否' });
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
  };
  res.writeHead(200, {
    'Content-Type': types[path.extname(file)] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
    'Cache-Control': 'no-cache',
  });
  if (method === 'HEAD') res.end();
  else
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res);
}
export function sendError(res, e, log) {
  const expected =
    e instanceof InputError ||
    e instanceof URIError ||
    ['ENOENT', 'EACCES', 'EPERM'].includes(e?.code);
  if (!expected) {
    const label = 'Launcher error: ' + (e?.code ?? e?.name ?? 'Unknown');
    log(label);
    // The UI log is served over HTTP. Keep private diagnostics in the local console.
    const detail = String(e?.stack || e?.message || e).replace(
      /((?:authorization|x-api-key|x-tela-session|token|password|api[_-]?key)["']?\s*[:=]\s*["']?(?:Bearer\s+)?)[^"'\s&,]+/gi,
      '$1[redacted]',
    );
    console.error(label, detail.slice(0, 16384));
  }
  if (res.headersSent) return res.destroy();
  if (e instanceof InputError || e instanceof URIError) return json(res, 400, { error: e.message });
  if (e?.code === 'ENOENT')
    return json(res, 404, { error: '指定されたファイルまたはフォルダがありません' });
  if (['EACCES', 'EPERM'].includes(e?.code))
    return json(res, 403, { error: 'ファイルまたはフォルダへのアクセスが拒否されました' });
  json(res, 500, { error: 'ランチャーの内部処理に失敗しました' });
}
