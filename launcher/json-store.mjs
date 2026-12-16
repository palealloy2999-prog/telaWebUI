import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

// A second request must never quarantine a replacement written by the first.
const pending = new Map();
async function serialized(file, operation) {
  const key = path.resolve(file);
  const task = (pending.get(key) ?? Promise.resolve()).catch(() => {}).then(operation);
  pending.set(key, task);
  try {
    return await task;
  } finally {
    if (pending.get(key) === task) pending.delete(key);
  }
}

async function retry(operation) {
  for (let i = 0; ; i++) {
    try {
      return await operation();
    } catch (error) {
      if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      await delay(25 * 2 ** i);
    }
  }
}

export async function atomicJson(file, value) {
  const data = JSON.stringify(value, null, 2);
  if (data === undefined) throw Error('Invalid JSON value');
  return serialized(file, async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = file + '.' + randomUUID() + '.tmp';
    const handle = await fs.open(tmp, 'wx');
    try {
      try {
        await handle.writeFile(data + '\n');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await retry(() => fs.rename(tmp, file));
    } catch (error) {
      await retry(() => fs.unlink(tmp)).catch((e) => {
        if (e.code !== 'ENOENT') error.cause = e;
      });
      throw error;
    }
  });
}

export function objectValue(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Invalid JSON object');
  return value;
}

// Only the user-owned copy is recoverable. I/O failures must not trigger a reset.
export function readJson(file, { log = console.warn, validate = objectValue, onCorrupt } = {}) {
  return serialized(file, async () => {
    let bytes;
    try {
      bytes = await retry(() => fs.readFile(file));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return validate(JSON.parse(text));
    } catch {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backup = file + '.corrupt-' + stamp + '-' + randomUUID();
      // An external editor may have saved a valid replacement while we were reading.
      if (!bytes.equals(await retry(() => fs.readFile(file))))
        throw Error('JSON changed during recovery: ' + path.basename(file));
      await retry(() => fs.rename(file, backup));
      log('設定データを読み取れないため退避しました: ' + path.basename(backup));
      return onCorrupt ? onCorrupt() : null;
    }
  });
}
