import { once } from 'node:events';

// Claim the configured port before touching history, caches or the UI build.
export async function listen(server, port) {
  server.listen(port, '127.0.0.1');
  try {
    await once(server, 'listening');
    return true;
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    const response = await fetch(`http://127.0.0.1:${port}/launcher/instance`, {
      method: 'HEAD',
      redirect: 'error',
      signal: AbortSignal.timeout(2000),
    }).catch(() => null);
    if (response?.headers.get('x-tela-webui') === 'ready') return false;
    if (response?.headers.get('x-tela-webui') === 'starting')
      throw Error('tela WebUIは起動準備中です。しばらくお待ちください。');
    throw Error(`ポート ${port} は使用中です。tela WebUIを確認できませんでした。`);
  }
}
