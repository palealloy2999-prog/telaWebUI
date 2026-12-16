import fs from 'node:fs/promises';
import path from 'node:path';
export { atomicJson } from './json-store.mjs';
import { readModelQuant } from './model-format.mjs';

export const defaultModelRoot = 'user/tela-data/models';
export const folders = [
  'diffusion_models',
  'loras',
  'text_encoders',
  'vae',
  'refmods',
  'plato_keys',
  'upscale_models',
  'latent_upscale_models',
  'model_patches',
];
const namePattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
export function presetName(name) {
  if (typeof name !== 'string' || !namePattern.test(name))
    throw new Error('プリセット名は英数字・ハイフン・アンダースコア（80字以内）');
  return name;
}
export function bare(value, required = false) {
  if (
    typeof value !== 'string' ||
    (required && !value) ||
    /[\\/:\x00-\x1f]/.test(value) ||
    value === '.' ||
    value === '..'
  )
    throw new Error('モデルはパスを含まないファイル名を指定してください');
  return value;
}
export function inside(root, target) {
  const relative = path.relative(root, target);
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
  );
}
// tela v0.5.19 cli.h, plan/make.cpp and h3/options.cpp. All take one value.
const extraOptions = new Set([
  'steps',
  'cfg',
  'sampler',
  'knots',
  'shift',
  'vram-budget',
  'ram-budget',
  'gpu-limit',
  'qkv-chunk',
  'preload-codecs',
  'ref-cache',
  'ref-vlm-drop',
  'ref-tokens',
  'spark-warmup',
  'step-cache',
  'step-cache-thresh',
  'step-cache-alpha',
  'window-frames',
  'window-overlap',
  'window-rope',
  'window-blend',
  'denoise',
  'guide-megapixels',
  'sheet-megapixels',
]);
function checkExtraFlags(flags) {
  for (let i = 0; i < flags.length; i++) {
    const match = /^--([a-z0-9-]+)(?:=(.*))?$/.exec(flags[i]);
    if (!match || !extraOptions.has(match[1]))
      throw new Error(
        'extraFlags: ' +
          (match ? '--' + match[1] : '項目 ' + (i + 1)) +
          ' は許可された生成オプションではありません。モデルは専用欄で指定してください',
      );
    const value = match[2] ?? flags[++i];
    if (!value || !/^[a-zA-Z0-9.+][a-zA-Z0-9.,_+:/%-]*$/.test(value))
      throw new Error('extraFlags: --' + match[1] + ' の値が未指定または不正です');
  }
}
export function validatePreset(p, { stored = false } = {}) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('プリセット形式が不正');
  presetName(p.name);
  bare(p.checkpoint, true);
  bare(p.textEncoder ?? '');
  if (p.type !== undefined && !['video', 'image'].includes(p.type))
    throw new Error('Invalid preset type');
  bare(p.imageVae ?? '');
  bare(p.videoVae ?? '');
  bare(p.audioVae ?? '');
  bare(p.platoKey ?? '');
  if (typeof p.label !== 'string' || typeof p.spark !== 'boolean')
    throw new Error('label / spark が不正');
  const quants = {
    dit: ['auto', 'int8', 'w4a4', 'w4a8', 'nvfp4', 'nvfp4a8', 'bf16'],
    text: ['auto', 'int8', 'int4', 'w4a8', 'nvfp4', 'nvfp4a8', 'bf16'],
    'vae-video-dec': ['auto', 'int8', 'int8:bf16', 'int4'],
  };
  if (!p.quant || Array.isArray(p.quant)) throw new Error('quant が不正');
  for (const [key, value] of Object.entries(p.quant))
    if (!quants[key]?.includes(value)) throw new Error(`quant ${key}=${value} は未対応`);
  if (!Array.isArray(p.loras) || p.loras.length > 50) throw new Error('loras が不正');
  for (const l of p.loras) {
    bare(l.file, true);
    if (!Number.isFinite(l.strength) || !['', undefined, 'fold', 'branch'].includes(l.mode))
      throw new Error('LoRA強度 / mode が不正');
  }
  if (
    !Array.isArray(p.extraFlags) ||
    p.extraFlags.some((v) => typeof v !== 'string' || /[\x00\r\n]/.test(v))
  )
    throw new Error('extraFlags は文字列配列で指定');
  if (!stored) checkExtraFlags(p.extraFlags);
  if (!p.defaults || typeof p.defaults !== 'object' || Array.isArray(p.defaults))
    throw new Error('defaults はオブジェクトで指定');
  return structuredClone({
    ...p,
    quant: { dit: 'auto', text: 'auto', 'vae-video-dec': 'auto', ...p.quant },
  });
}
export function validateConfig(c, root) {
  if (!c || typeof c !== 'object') throw new Error('設定が不正');
  for (const key of ['webPort', 'telaPort'])
    if (!Number.isInteger(c[key]) || c[key] < 1024 || c[key] > 65535)
      throw new Error(`${key} が不正`);
  if (c.webPort === c.telaPort) throw new Error('ポートは別々に指定してください');
  for (const directory of [c.saveDirectory, c.imageSaveDirectory]) {
    if (
      directory !== undefined &&
      (typeof directory !== 'string' ||
        (process.platform === 'win32' && /^(?:[a-z]:(?![\\/])|[\\/](?![\\/]))/i.test(directory)) ||
        (directory &&
          !path.isAbsolute(directory) &&
          !inside(root, path.resolve(root, directory))) ||
        /[\x00\r\n]/.test(directory))
    )
      throw new Error('WebUI外の出力フォルダは絶対パスで指定してください');
  }
  if (typeof c.telaPath !== 'string' || !c.telaPath || /[\x00\r\n]/.test(c.telaPath))
    throw new Error('telaPath を指定してください');
  if (typeof c.comfyModels !== 'string' || /[\x00\r\n]/.test(c.comfyModels))
    throw new Error('モデルルートが不正です');
  const modelsRoot = path.resolve(root, c.comfyModels.trim() || defaultModelRoot);
  if (inside(path.join(root, 'user', 'model-view'), modelsRoot))
    throw new Error('モデルルートには参照リンクではなく実フォルダを指定してください');
  if (!Number.isInteger(c.readyTimeoutMs) || c.readyTimeoutMs < 1000 || c.readyTimeoutMs > 1800000)
    throw new Error('readyTimeoutMs は1000〜1800000');
  presetName(c.defaultPreset);
  if (!c.folderSources || typeof c.folderSources !== 'object')
    throw new Error('folderSources が不正');
  for (const [key, val] of Object.entries(c.folderSources)) {
    if (
      !folders.includes(key) ||
      typeof val !== 'string' ||
      !inside(path.resolve(modelsRoot), path.resolve(modelsRoot, val))
    )
      throw new Error('folderSources はモデルルート配下の相対パスのみ');
  }
  const config = structuredClone({ ...c, comfyModels: modelsRoot });
  delete config.telaModels;
  return config;
}

export function storedConfig(config, root) {
  const absolute = path.resolve(root, config.comfyModels);
  const relative = path.relative(root, absolute).split(path.sep).join('/');
  return { ...config, comfyModels: inside(root, absolute) ? relative || '.' : absolute };
}

export async function prepareDefaultModels(root) {
  for (const dir of [...folders, 'llm'])
    await fs.mkdir(path.join(root, defaultModelRoot, dir), { recursive: true });
}
export async function sourceFolder(config, dir) {
  if (!folders.includes(dir)) throw new Error('許可されていないモデル区分');
  if (!config.comfyModels) return null;
  const root = await fs.realpath(config.comfyModels);
  const candidate = path.resolve(root, config.folderSources[dir] || dir);
  if (!inside(root, candidate)) throw new Error('モデルルート外のパス');
  let real;
  try {
    real = await fs.realpath(candidate);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  if (!inside(root, real)) throw new Error('モデルルート外へのリンク');
  return real;
}
export async function listFiles(config, root, dir) {
  const source = await sourceFolder(config, dir);
  if (!source) return [];
  return scanSafetensors(source);
}
export async function scanSafetensors(source, directories) {
  const result = [];
  const seen = new Set();
  async function walk(base, current, depth = 0) {
    if (depth > 12 || result.length > 20000) return;
    let entries;
    try {
      if (directories)
        directories.set(current, (await fs.lstat(current, { bigint: true })).mtimeNs);
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    }
    for (const entry of entries) {
      const file = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await walk(base, file, depth + 1);
      else if (entry.isFile() && /\.safetensors$/i.test(entry.name)) {
        const real = await fs.realpath(file);
        if (!inside(base, real) || seen.has(real.toLowerCase())) continue;
        seen.add(real.toLowerCase());
        const st = await fs.stat(real);
        result.push({
          name: entry.name,
          relative: path.relative(base, real),
          bytes: st.size,
          root: base,
          path: real,
        });
      }
    }
  }
  await walk(source, source);
  return result.sort((a, b) => a.name.localeCompare(b.name));
}
async function unchanged(directories) {
  for (const [dir, stamp] of directories) {
    const st = await fs.lstat(dir, { bigint: true }).catch(() => null);
    if (!st?.isDirectory() || st.mtimeNs !== stamp) return false;
  }
  return true;
}
// One cache per launcher. Explicit UI listings remain fresh.
export function createModelCatalog(now = Date.now) {
  const cache = new Map();
  const pending = new Map();
  async function load(source) {
    const old = cache.get(source);
    if (old && now() < old.expires && (await unchanged(old.directories))) return old;
    cache.delete(source);
    const directories = new Map();
    const files = await scanSafetensors(source, directories);
    const byName = new Map();
    for (const file of files) byName.set(file.name, byName.has(file.name) ? null : file);
    const entry = { files, byName, directories, expires: now() + 3000 };
    if (cache.size >= 16) cache.delete(cache.keys().next().value);
    cache.set(source, entry);
    return entry;
  }
  return (source) => {
    if (!pending.has(source))
      pending.set(
        source,
        load(source).finally(() => pending.delete(source)),
      );
    return pending.get(source);
  };
}
export async function checkedAsset(file) {
  const real = await fs.realpath(file.path);
  if (real !== file.path || !inside(file.root, real) || !(await fs.stat(real)).isFile())
    throw new Error('モデルのパスが変更されました: ' + file.name);
  return real;
}
function assetResolver(config, catalog) {
  const sources = new Map();
  const indexes = new Map();
  return async (dir, name) => {
    bare(name, true);
    if (!sources.has(dir)) sources.set(dir, await sourceFolder(config, dir));
    const source = sources.get(dir);
    if (source && !indexes.has(source)) indexes.set(source, (await catalog(source)).byName);
    const match = indexes.get(source)?.get(name);
    if (match === null) throw new Error(`同名ファイルが複数あります: ${name}`);
    if (!match) throw new Error(`モデルが見つかりません: ${dir}/${name}`);
    return checkedAsset(match);
  };
}
export async function resolveAsset(config, root, dir, name) {
  return assetResolver(config, createModelCatalog())(dir, name);
}
export async function commandFor(config, root, raw, upscaleSpec, catalog = createModelCatalog()) {
  const resolve = assetResolver(config, catalog);
  const p = validatePreset(raw);
  const checkpoint = await resolve('diffusion_models', p.checkpoint);
  const textEncoder = p.textEncoder ? await resolve('text_encoders', p.textEncoder) : '';
  const argv = ['serve', '--listen', `127.0.0.1:${config.telaPort}`, '--checkpoint', checkpoint];
  if (p.type === 'image') {
    argv.push('--image-vae', p.imageVae ? await resolve('vae', p.imageVae) : 'auto');
    if (p.videoVae) argv.push('--video-vae', await resolve('vae', p.videoVae));
    if (!p.loras.length) argv.push('--lora', 'none');
  } else if (p.videoVae) {
    const videoVae = await resolve('vae', p.videoVae);
    argv.push('--video-vae', videoVae, '--video-vae-decode', videoVae);
  }
  if (p.type !== 'image' && p.audioVae) argv.push('--audio-vae', await resolve('vae', p.audioVae));
  for (const [part, requested] of Object.entries(p.quant)) {
    if (p.type === 'image' && part === 'vae-video-dec') continue;
    let quant = requested;
    if (requested === 'auto') {
      // Omit the precision flag for auto to use tela's decoder precision default.
      if (part === 'vae-video-dec') continue;
      if (part === 'text' && !textEncoder) {
        argv.push('--quant', 'text=auto');
        continue;
      }
      const model = part === 'dit' ? checkpoint : textEncoder;
      quant = await readModelQuant(model, part);
      if (!quant)
        throw new Error(
          `${part}のモデル形式を自動判別できません: ${path.basename(model)}。quantを手動指定してください`,
        );
    }
    argv.push('--quant', `${part}=${quant}`);
  }
  for (const lora of p.loras)
    argv.push(
      '--lora',
      `${await resolve('loras', lora.file)}:${lora.strength}${lora.mode ? ':' + lora.mode : ''}`,
    );
  if (textEncoder) argv.push('--text-encoder', textEncoder);
  if (p.platoKey) argv.push('--plato-key', await resolve('plato_keys', p.platoKey));
  argv.push('--spark', p.spark ? 'on' : 'off', ...p.extraFlags);
  if (upscaleSpec) {
    argv.push('--upscaler', upscaleSpec);
  }
  return {
    executable: path.resolve(root, config.telaPath),
    argv,
    env: {
      COMFYUI_MODELS: path.join(root, 'user', 'model-view'),
      TELA_MODELS: path.resolve(root, config.comfyModels),
      TELA_CACHE: path.join(root, 'user', 'cache'),
      TELA_OUTPUT_DIR: path.join(root, 'user', 'outputs'),
      TEMP: path.join(root, 'user', 'tmp'),
      TMP: path.join(root, 'user', 'tmp'),
    },
  };
}
export async function prepareModelView(config, root) {
  const view = path.join(root, 'user', 'model-view');
  await fs.mkdir(view, { recursive: true });
  for (const dir of folders) {
    const source = await sourceFolder(config, dir);
    const link = path.join(view, dir);
    try {
      const st = await fs.lstat(link);
      if (!st.isSymbolicLink()) {
        // Never recursively remove a model directory, even if configuration changes.
        await fs.rmdir(link);
      } else await fs.unlink(link);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    if (source) await fs.symlink(source, link, process.platform === 'win32' ? 'junction' : 'dir');
  }
  for (const dir of ['user/cache', 'user/tmp'])
    await fs.mkdir(path.resolve(root, dir), { recursive: true });
}
