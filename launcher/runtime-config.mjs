import { isDeepStrictEqual } from 'node:util';
import { InputError } from '../shared/input-error.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  validateConfig,
  atomicJson,
  defaultModelRoot,
  prepareDefaultModels,
  storedConfig,
} from './core.mjs';
export const sameLibrary = (a, b) =>
  a.comfyModels === b.comfyModels && isDeepStrictEqual(a.folderSources, b.folderSources);
// Config writes share the engine lock. Job admission rechecks the library after async validation.
export function createRuntimeConfig({
  root,
  configFile,
  stored,
  engineLock,
  isClosing,
  hasWork,
  telaFork,
}) {
  let config = validateConfig(stored, root);
  let updatingModels = false;
  async function save(incoming) {
    if (isClosing() || engineLock.busy) throw new InputError('起動操作中');
    return await engineLock.run(async () => {
      if (Object.hasOwn(incoming, 'telaPath') && incoming.telaPath !== config.telaPath)
        throw new InputError('telaPath は user/launcher.config.json でのみ変更できます');
      const next = validateConfig({ ...incoming, telaPath: config.telaPath }, root);
      const changesLibrary = !sameLibrary(config, next);
      if (changesLibrary && hasWork())
        throw new InputError('ジョブの待機・実行・保存中はモデルとフォルダの対応を変更できません');
      updatingModels = changesLibrary;
      try {
        if (next.comfyModels === path.resolve(root, defaultModelRoot))
          await prepareDefaultModels(root);
        if (!(await fs.stat(next.comfyModels)).isDirectory())
          throw new InputError('モデルルートにフォルダを指定してください');
        const stored = storedConfig(next, root);
        await atomicJson(configFile, stored);
        config = next;
        return stored;
      } finally {
        updatingModels = false;
      }
    });
  }
  return {
    save,
    get current() {
      // Only override the running process. Settings writes keep the user's original path.
      return telaFork ? { ...config, telaPath: 'runtime/tela-fork/bin/tela.exe' } : config;
    },
    snapshot: () => storedConfig(config, root),
    assertLibrary(checkedConfig) {
      if (updatingModels || !sameLibrary(checkedConfig, config))
        throw new InputError('モデル設定が変更されました。再度実行してください');
    },
  };
}
