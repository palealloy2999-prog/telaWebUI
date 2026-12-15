import { randomBytes } from 'node:crypto';

export function uiSession(port, development = false) {
  const tokens = new Map();
  const hosts = new Set(['127.0.0.1:' + port, 'localhost:' + port]);
  if (development) for (const host of ['127.0.0.1:5173', 'localhost:5173']) hosts.add(host);
  return (req, route) => {
    const h = req.headers;
    if (!hosts.has(h.host)) return false;
    const origin = h.origin === 'http://' + h.host;
    if (h.origin !== undefined && !origin) return false;
    const site = h['sec-fetch-site'];
    const api = route.startsWith('/launcher/') || route.startsWith('/tela/');
    if (site !== undefined && site !== 'same-origin' && (api || site !== 'none')) return false;
    if (!['GET', 'HEAD'].includes(req.method)) {
      if (!origin) return false;
      if (route === '/launcher/session' && req.method === 'POST' && h['x-tela-ui'] === '1') {
        if (!tokens.has(h.host)) tokens.set(h.host, randomBytes(32).toString('hex'));
        return { token: tokens.get(h.host) };
      }
      return tokens.has(h.host) && h['x-tela-session'] === tokens.get(h.host);
    }
    if (route === '/launcher/browse')
      return (
        (origin || site === 'same-origin') &&
        tokens.has(h.host) &&
        h['x-tela-session'] === tokens.get(h.host)
      );
    return true;
  };
}
