import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

// Content also works in portable installations without a Git checkout.
export async function uiFingerprint(root) {
  const hash = createHash('sha256');
  async function include(name) {
    const file = path.join(root, name);
    const stat = await fs.lstat(file).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (stat?.isDirectory()) {
      for (const child of (await fs.readdir(file)).sort()) await include(name + '/' + child);
    } else if (stat?.isFile()) {
      hash.update(JSON.stringify([name, stat.size])).update(await fs.readFile(file));
    }
  }
  for (const name of [
    'webui/src',
    'webui/config',
    'webui/package.json',
    'webui/package-lock.json',
    'shared',
    'scripts/generate-samplers.mjs',
    'tela/native/src/models/common/sampler.h',
  ])
    await include(name);
  return hash.digest('hex');
}
const stamp = (root) => path.join(root, 'dist', '.ui-build');
export async function uiCurrent(root) {
  try {
    await fs.access(path.join(root, 'dist', 'index.html'));
    return (await fs.readFile(stamp(root), 'utf8')) === (await uiFingerprint(root));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return false;
  }
}
export async function ensureBuild(root) {
  if (await uiCurrent(root)) return;
  console.log('Building WebUI...');
  const npm = path.join(root, 'runtime/node/node_modules/npm/bin/npm-cli.js');
  const child = spawn(process.execPath, [npm, 'run', 'build'], {
    cwd: path.join(root, 'webui'),
    stdio: 'inherit',
    windowsHide: true,
  });
  const [code] = await once(child, 'close');
  if (code !== 0 || !(await uiCurrent(root))) throw Error('WebUIのビルドに失敗しました');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  await fs.writeFile(stamp(root), await uiFingerprint(root));
}
