import { InputError } from '../shared/input-error.mjs';
import { readJson, objectValue } from './json-store.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicJson, checkedAsset, createModelCatalog } from './core.mjs';
import { upscaleDefaults, upscaleSelection } from '../shared/upscale.mjs';

function family(name) {
  if (/seedvr2/i.test(name) && !/vae/i.test(name)) return 'SeedVR2';
  if (/relayvsr/i.test(name) && !/vae|flash/i.test(name)) return 'RelayVSR';
}
function factor(name) {
  const match = /(?:^|[_.-])(?:x([24])|([24])x)(?=[_.-]|$)/i.exec(name);
  return Number(match?.[1] ?? match?.[2]) || 0;
}
async function scan(root, folder, lookup) {
  const dir = path.resolve(root, folder);
  try {
    if (!(await fs.stat(dir)).isDirectory()) throw new InputError('Not a folder: ' + folder);
  } catch (error) {
    if (error.code === 'ENOENT' && Object.values(upscaleDefaults).includes(folder)) return [];
    throw error;
  }
  return (await lookup(await fs.realpath(dir))).files;
}
function unique(files, name) {
  const matches = files.filter((f) => f.name === name);
  if (matches.length !== 1) throw new InputError('Missing or ambiguous upscale file: ' + name);
  return checkedAsset(matches[0]);
}
export function createUpscale(root, log, lookup = createModelCatalog()) {
  const file = path.join(root, 'user', 'upscale.json');
  async function catalog(input, modelsFor) {
    let stored = input;
    if (stored === undefined) {
      stored =
        (await readJson(file, {
          log,
          validate(value) {
            objectValue(value);
            for (const key of Object.keys(upscaleDefaults)) {
              if (typeof value[key] !== 'string' || /[\r\n]/.test(value[key]))
                throw new InputError('Invalid upscale folder');
            }
            return value;
          },
        })) ?? upscaleDefaults;
    }
    const folders = {};
    for (const [key, fallback] of Object.entries(upscaleDefaults)) {
      const v = stored?.[key];
      if (typeof v !== 'string' || /[\r\n]/.test(v)) throw new InputError('Invalid upscale folder');
      folders[key] = v.trim() || fallback;
    }
    // Show the saved paths even when an external drive is disconnected.
    const read = async (dir) => {
      try {
        return await scan(root, dir, modelsFor);
      } catch (error) {
        if (input === undefined && ['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) return [];
        throw error;
      }
    };
    const [models, vaes] = await Promise.all([read(folders.models), read(folders.vaes)]);
    const choices = [];
    for (const { name } of models) {
      const kind = family(name);
      if (!kind) continue;
      const fixed = kind === 'RelayVSR' ? factor(name) : 0;
      if (kind === 'RelayVSR' && !fixed) continue;
      const decoders = vaes
        .filter((v) =>
          kind === 'SeedVR2'
            ? /(?:seedvr2.*vae|^ema_vae)/i.test(v.name)
            : /relayvsr/i.test(v.name) &&
              /flash|vae/i.test(v.name) &&
              (!factor(v.name) || factor(v.name) === fixed),
        )
        .map((v) => v.name);
      choices.push({ name, fixed, decoders });
    }
    return { folders, choices, models, vaes };
  }
  return {
    async settings(input) {
      const { folders, choices } = await catalog(input, createModelCatalog());
      if (input !== undefined) await atomicJson(file, folders);
      return { folders, choices };
    },
    async resolve(value) {
      if (value === undefined) return;
      const { model, vae, scale } = upscaleSelection(value);
      const { choices, models, vaes } = await catalog(undefined, lookup);
      const choice = choices.find((c) => c.name === model);
      if (!choice || !choice.decoders.includes(vae) || (choice.fixed && scale !== choice.fixed))
        throw new InputError('Upscale model, scale or decoder unavailable. Check Settings.');
      return (await unique(models, model)) + ':x' + scale + ':vae=' + (await unique(vaes, vae));
    },
  };
}
