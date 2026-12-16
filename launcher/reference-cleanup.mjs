import fs from 'node:fs/promises';
import path from 'node:path';
import { referenceRoot } from './user-data.mjs';
import { InputError } from '../shared/input-error.mjs';

// Called only on explicit deletion, while uploads, draft changes and job admission are blocked.
export async function clearUnusedReferences(userDir, records, now = Date.now()) {
  let root;
  try {
    root = await referenceRoot(userDir);
  } catch (error) {
    if (error.code === 'ENOENT') return { removed: 0 };
    throw error;
  }
  const keys = new Set();
  const sizes = new Set();
  function protect(refs, legacy) {
    if (!Array.isArray(refs)) throw new InputError('参照情報を確認できないため削除を中止しました');
    for (const ref of refs) {
      if (/^[a-f0-9]{64}$/.test(ref?.storageKey)) keys.add(ref.storageKey);
      else if (legacy && Number.isSafeInteger(ref?.bytes) && ref.bytes >= 0) sizes.add(ref.bytes);
      else throw new InputError('参照情報を確認できないため削除を中止しました');
    }
  }
  for (const job of records) protect(job.refs ?? [], true);
  // Do not use a recovery reader here: corrupt files must never count as empty drafts.
  for (const item of await fs.readdir(userDir, { withFileTypes: true })) {
    if (!/^(?:generation|image-generation|legacy-image-[a-f0-9]{64})\.json$/i.test(item.name))
      continue;
    if (!item.isFile()) throw new InputError('生成設定を確認できません');
    const text = await fs.readFile(path.join(userDir, item.name), 'utf8');
    protect(JSON.parse(text.replace(/^\uFEFF/, '')).refs, false);
  }
  let removed = 0;
  for await (const item of await fs.opendir(root)) {
    if (
      !item.isFile() ||
      !/^[a-f0-9]{64}\.bin$/.test(item.name) ||
      keys.has(item.name.slice(0, 64))
    )
      continue;
    const file = path.join(root, item.name);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || sizes.has(stat.size) || now - stat.mtimeMs < 600000) continue;
    if ((await referenceRoot(userDir)) !== root) throw new Error('Reference root changed');
    await fs.unlink(file);
    removed++;
  }
  return { removed };
}
