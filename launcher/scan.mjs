import fs from 'node:fs/promises';
import path from 'node:path';
import { InputError } from '../shared/input-error.mjs';

export function scanBudget() {
  return { remaining: 20000 };
}

// Count all entries, including unrelated files, across the entire request.
export async function* directoryEntries(dir, budget = scanBudget()) {
  for await (const entry of await fs.opendir(dir)) {
    if (budget.remaining-- <= 0)
      throw new InputError('検索対象が2万件を超えました。フォルダを絞り込んでください');
    yield entry;
  }
}

export async function walkModels(
  base,
  visit,
  { budget = scanBudget(), directories, skipDenied } = {},
) {
  if (path.parse(base).root === base)
    throw new InputError('ドライブ直下ではなくモデルのフォルダを指定してください');
  async function walk(dir, depth) {
    try {
      if (directories) directories.set(dir, (await fs.lstat(dir, { bigint: true })).mtimeNs);
      for await (const entry of directoryEntries(dir, budget)) {
        if (entry.isSymbolicLink()) continue;
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (depth < 12) await walk(file, depth + 1);
        } else if (entry.isFile()) {
          try {
            await visit(file, entry.name);
          } catch (error) {
            if (!skipDenied || !['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) throw error;
          }
        }
      }
    } catch (error) {
      if (error.code === 'ENOENT' || (skipDenied && ['EACCES', 'EPERM'].includes(error.code)))
        return;
      throw error;
    }
  }
  await walk(base, 0);
}
