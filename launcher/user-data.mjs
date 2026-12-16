import { InputError } from '../shared/input-error.mjs';
import { readJson, objectValue } from './json-store.mjs';
import fs from 'node:fs/promises';
import { workspaceParams, assertKind } from '../shared/workspace.mjs';
import { validWorkspaceResolution } from '../shared/dimensions.mjs';
import path from 'node:path';
import { createWriteStream } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  atomicJson,
  inside,
  validatePreset,
  defaultModelRoot,
  prepareDefaultModels,
  storedConfig,
} from './core.mjs';

async function copyIfMissing(source, destination) {
  try {
    await fs.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
  } catch (e) {
    if (!['ENOENT', 'EEXIST'].includes(e.code)) throw e;
  }
}
export function readPresetFile(root, presetsDir, name, log = console.warn) {
  if (!/^[\w-]+\.json$/.test(name)) throw Error('Invalid preset filename');
  const file = path.join(presetsDir, name);
  const validate = (value) => validatePreset(value, { stored: true });
  return readJson(file, {
    log,
    validate,
    async onCorrupt() {
      // Only replace a quarantined bundled preset. A deliberately deleted preset stays deleted.
      const template = path.join(root, 'defaults', 'presets', name);
      let text;
      try {
        text = await fs.readFile(template, 'utf8');
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
      const preset = validate(JSON.parse(text.replace(/^\uFEFF/, '')));
      await fs.copyFile(template, file, fs.constants.COPYFILE_EXCL);
      log('同梱プリセットを復元しました: ' + name);
      return preset;
    },
  });
}
export async function initializeUserData(root, { log, checkConfig } = {}) {
  const userDir = path.join(root, 'user');
  const presetsDir = path.join(userDir, 'presets');
  const configFile = path.join(userDir, 'launcher.config.json');
  await fs.mkdir(presetsDir, { recursive: true });
  await fs.mkdir(path.join(userDir, 'references'), { recursive: true });
  await copyIfMissing(path.join(root, 'launcher.config.json'), configFile);
  await copyIfMissing(path.join(root, 'defaults', 'launcher.config.example.json'), configFile);
  for (const directory of [path.join(root, 'presets'), path.join(root, 'defaults', 'presets')]) {
    if (
      directory === path.join(root, 'defaults', 'presets') &&
      (await fs.readdir(presetsDir)).length
    )
      continue;
    let files;
    try {
      files = await fs.readdir(directory);
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      throw e;
    }
    for (const name of files.filter((name) => /^[\w-]+\.json$/.test(name)))
      await copyIfMissing(path.join(directory, name), path.join(presetsDir, name));
  }
  // Upgrade an existing video-only installation without replacing local edits.
  const imagePreset = 'minimax-h3-image-int8.json';
  await copyIfMissing(
    path.join(root, 'defaults', 'presets', imagePreset),
    path.join(presetsDir, imagePreset),
  );
  const moved = [];
  for (const name of [
    'cache',
    'tmp',
    'model-view',
    'tela-data',
    'npm-cache',
    'doctor.json',
    'installation.json',
    'launcher.stdout.log',
    'launcher.stderr.log',
  ]) {
    const from = path.resolve(root, 'runtime', name),
      to = path.resolve(userDir, name);
    if (!inside(root, from) || !inside(userDir, to)) throw new Error('移行先が作業フォルダ外です');
    try {
      await fs.lstat(from);
      let target = to;
      try {
        await fs.lstat(to);
        target = path.join(userDir, 'legacy', `${name}-${randomUUID()}`);
        await fs.mkdir(path.dirname(target), { recursive: true });
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
      await fs.rename(from, target);
      moved.push({ from, to: target });
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  const validate = (value) => {
    objectValue(value);
    const modelRoot = value.comfyModels || value.telaModels || defaultModelRoot;
    if (typeof modelRoot !== 'string') throw Error('Invalid model root');
    checkConfig?.({ ...value, comfyModels: modelRoot }, root);
    return value;
  };
  let config = await readJson(configFile, { log, validate });
  if (!config) {
    const template = path.join(root, 'defaults', 'launcher.config.example.json');
    config = validate(JSON.parse((await fs.readFile(template, 'utf8')).replace(/^\uFEFF/, '')));
    await atomicJson(configFile, config);
  }
  // Keep an existing library in place. Only fall back to the former write
  // directory when there was no configured model library.
  const previous = JSON.stringify(config);
  let selected = path.resolve(root, config.comfyModels || config.telaModels || defaultModelRoot);
  // Git can remove the old Models directory when it contained only .gitkeep files.
  if (selected === path.join(root, 'Models')) {
    try {
      await fs.access(selected);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      selected = path.resolve(root, config.telaModels || defaultModelRoot);
    }
  }
  const migration = moved.find((item) => inside(item.from, selected));
  config.comfyModels = migration
    ? path.join(migration.to, path.relative(migration.from, selected))
    : selected;
  delete config.telaModels;
  if (config.comfyModels === path.resolve(root, defaultModelRoot)) await prepareDefaultModels(root);
  const stored = storedConfig(config, root);
  if (JSON.stringify(stored) !== previous) await atomicJson(configFile, stored);
  for (const name of ['launcher.config.json', 'presets']) {
    const from = path.resolve(root, name),
      to = path.resolve(userDir, 'legacy', `${name}-${randomUUID()}`);
    if (!inside(root, from) || !inside(userDir, to)) throw new Error('移行先が作業フォルダ外です');
    try {
      await fs.lstat(from);
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.rename(from, to);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  return { userDir, presetsDir, configFile, config: stored };
}
export function readUserJson(userDir, name, options = {}) {
  const validate = (value) => {
    if (name === 'history.json' || name === 'image-history.json') {
      if (
        !Array.isArray(value) ||
        value.some(
          (row) =>
            !row ||
            typeof row !== 'object' ||
            Array.isArray(row) ||
            typeof row.localId !== 'string',
        )
      )
        throw Error('Invalid history');
      return value;
    }
    objectValue(value);
    if (name === 'saved-videos.json' && Object.values(value).some((v) => typeof v !== 'string'))
      throw Error('Invalid output index');
    return value;
  };
  return readJson(path.join(userDir, name), { validate, ...options });
}
const validKey = (key) => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);
export async function referenceRoot(userDir) {
  if ((await fs.lstat(userDir)).isSymbolicLink())
    throw new InputError('参照フォルダのパスを拒否しました');
  const dir = path.join(userDir, 'references');
  const info = await fs.lstat(dir);
  const real = await fs.realpath(dir);
  if (!info.isDirectory() || info.isSymbolicLink() || !inside(await fs.realpath(userDir), real))
    throw new InputError('参照フォルダのパスを拒否しました');
  return real;
}
export async function referenceFile(userDir, key) {
  if (!validKey(key)) throw new InputError('参照ファイルIDが不正です');
  const root = await referenceRoot(userDir);
  const file = await fs.realpath(path.join(root, key + '.bin'));
  if (!inside(root, file) || !(await fs.stat(file)).isFile())
    throw new InputError('参照ファイルのパスを拒否しました');
  return file;
}
export async function storeReference(userDir, input, limit = 256 * 1024 * 1024) {
  await fs.mkdir(path.join(userDir, 'references'), { recursive: true });
  const root = await referenceRoot(userDir);
  const temporary = path.join(root, randomUUID() + '.tmp');
  const hash = createHash('sha256');
  let bytes = 0;
  const count = new Transform({
    transform(chunk, encoding, done) {
      bytes += chunk.length;
      if (bytes > limit) return done(new InputError('参照ファイルは256MiB以内で指定してください'));
      hash.update(chunk);
      done(null, chunk);
    },
  });
  try {
    await pipeline(input, count, createWriteStream(temporary, { flags: 'wx' }));
    const storageKey = hash.digest('hex');
    const destination = path.join(root, storageKey + '.bin');
    try {
      await referenceFile(userDir, storageKey);
      await fs.unlink(temporary);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      await fs.rename(temporary, destination);
    }
    return { storageKey, bytes };
  } catch (e) {
    await fs.unlink(temporary).catch(() => {});
    throw e;
  }
}
export async function saveGeneration(userDir, value, log) {
  if (
    value?.version !== 1 ||
    typeof value.prompt !== 'string' ||
    !value.params ||
    typeof value.params !== 'object' ||
    !Array.isArray(value.refs)
  )
    throw new InputError('生成入力の形式が不正です');
  const kind = assertKind(value.params, value.preset ?? {}, value.kind);
  if (kind === 'image' && value.refs.some((r) => r.kind !== 'picture'))
    throw new InputError('Invalid image reference');
  if (!validWorkspaceResolution(value.params, kind === 'image'))
    throw new InputError('生成モードに対応していない解像度です');
  const refs = await Promise.all(
    value.refs.map(async (ref) => {
      if (
        !validKey(ref.storageKey) ||
        typeof ref.name !== 'string' ||
        !['picture', 'video', 'audio'].includes(ref.kind)
      )
        throw new InputError('参照メタ情報が不正です');
      await referenceFile(userDir, ref.storageKey);
      return { ...ref, storedPath: `references/${ref.storageKey}.bin` };
    }),
  );
  const saved = {
    version: 1,
    prompt: value.prompt,
    ...(value.draft ? { draft: value.draft } : {}),
    params: workspaceParams(value.params, kind === 'image'),
    refs,
    ...(value.preset ? { preset: validatePreset(value.preset) } : {}),
  };
  // A pre-split installation can have two distinct image drafts. Preserve the displaced one before its first video write.
  if (kind === 'video') {
    const previous = await readUserJson(userDir, 'generation.json', { log });
    if (
      previous?.preset?.type === 'image' ||
      (!previous?.preset && previous?.params?.mode === 'Image' && previous.params.frames === 1)
    ) {
      const hash = createHash('sha256').update(JSON.stringify(previous)).digest('hex');
      const backup = path.join(userDir, 'legacy-image-' + hash + '.json');
      await copyIfMissing(path.join(userDir, 'generation.json'), backup);
    }
  }
  await atomicJson(
    path.join(userDir, kind === 'image' ? 'image-generation.json' : 'generation.json'),
    saved,
  );
  return saved;
}
