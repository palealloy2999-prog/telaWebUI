import path from 'node:path';
import { spawn } from 'node:child_process';

export function openBrowser(port, spawnBrowser = spawn) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('WebUIポートが不正です');
  const url = `http://127.0.0.1:${port}`;
  return new Promise((resolve, reject) => {
    const child = spawnBrowser(
      path.join(process.env.SystemRoot || 'C:/Windows', 'explorer.exe'),
      [url],
      { windowsHide: true, stdio: 'ignore', shell: false },
    );
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ブラウザを開けませんでした: ${url}`));
    });
  });
}
