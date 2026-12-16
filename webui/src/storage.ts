import { recordKind } from '../../shared/workspace.mjs';
import { tr } from './i18n.mjs';
import type { JobRecord } from './types';
import { artifactStem } from '../../shared/artifacts.mjs';
import { embedMetadata } from '../../shared/mp4-metadata.mjs';
const db = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('tela-local-studio', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('state');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
export async function readState<T>(key: string): Promise<T | undefined> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const r = database.transaction('state').objectStore('state').get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    if (r.transaction) r.transaction.oncomplete = () => database.close();
  });
}
export async function writeState(key: string, value: unknown) {
  const database = await db();
  return new Promise<void>((resolve, reject) => {
    const tx = database.transaction('state', 'readwrite');
    tx.objectStore('state').put(value, key);
    tx.oncomplete = () => {
      database.close();
      resolve();
    };
    const fail = () => {
      database.close();
      reject(tx.error || new Error(tr('browserSave')));
    };
    tx.onerror = fail;
    tx.onabort = fail;
  });
}
export interface SaveDirectory {
  name: string;
  queryPermission: (o: { mode: string }) => Promise<string>;
  requestPermission: (o: { mode: string }) => Promise<string>;
  getFileHandle: (
    name: string,
    o: { create: boolean },
  ) => Promise<{
    getFile?: () => Promise<File>;
    createWritable: () => Promise<{
      write: (value: Blob | string) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}
import { embedPng } from '../../shared/png-metadata.mjs';
export async function chooseDirectory(image = false): Promise<SaveDirectory> {
  const picker = (
    window as unknown as { showDirectoryPicker?: (o: object) => Promise<SaveDirectory> }
  ).showDirectoryPicker;
  if (!picker) throw new Error(tr('chrome'));
  const directory = await picker.call(window, { mode: 'readwrite' });
  await writeState(image ? 'image-directory' : 'directory', directory);
  return directory;
}
export async function saveJob(
  job: JobRecord,
  url: string,
  directory: SaveDirectory,
  interactive: boolean,
  embed = false,
) {
  const permission = await directory.queryPermission({ mode: 'readwrite' });
  if (
    permission !== 'granted' &&
    (!interactive || (await directory.requestPermission({ mode: 'readwrite' })) !== 'granted')
  )
    throw new Error(tr('writePermission'));
  const response = await fetch(url);
  if (!response.ok) throw new Error(tr('expired'));
  const original = await response.blob();
  const image = recordKind(job) === 'image';
  const blob = embed ? await (image ? embedPng : embedMetadata)(original, job) : original;
  const ext = image ? 'png' : 'mp4';
  const stem = artifactStem(job);
  for (const [extension, data] of [[ext, blob]] as const) {
    const handle = await directory.getFileHandle(`${stem}.${extension}`, { create: true });
    const writer = await handle.createWritable();
    await writer.write(data);
    await writer.close();
  }
  return `${directory.name}/${stem}.${ext}`;
}
