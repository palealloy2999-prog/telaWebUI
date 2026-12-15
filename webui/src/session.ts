let pending: Promise<string> | undefined;
async function loadToken() {
  const response = await fetch('/launcher/session', {
    method: 'POST',
    headers: { 'X-Tela-UI': '1' },
    mode: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('WebUI session: ' + response.status);
  const { token } = await response.json();
  if (!token) throw new Error('Invalid WebUI session');
  return token as string;
}
export async function uiFetch(url: string, options: RequestInit = {}) {
  if ((options.method ?? 'GET') === 'GET' && !url.startsWith('/launcher/browse'))
    return fetch(url, options);
  const request = (pending ??= loadToken().catch((e) => {
    pending = undefined;
    throw e;
  }));
  const headers = new Headers(options.headers);
  headers.set('X-Tela-Session', await request);
  const response = await fetch(url, {
    ...options,
    headers,
    mode: 'same-origin',
    redirect: 'error',
  });
  if (response.status === 403 && pending === request) pending = undefined;
  return response;
}
