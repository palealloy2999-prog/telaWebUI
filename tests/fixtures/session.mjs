export async function sessionHeaders(origin) {
  const response = await fetch(origin + '/launcher/session', {
    method: 'POST',
    headers: { Origin: origin, 'X-Tela-UI': '1' },
  });
  if (!response.ok) throw new Error('Session ' + response.status);
  return { Origin: origin, 'X-Tela-Session': (await response.json()).token };
}
export async function uiFetch(url, options = {}) {
  if (!options.method || options.method === 'GET') return fetch(url, options);
  const headers = await sessionHeaders(new URL(url).origin);
  return fetch(url, { ...options, headers: { ...headers, ...options.headers } });
}
