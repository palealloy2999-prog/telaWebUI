import { directoryEntries } from './scan.mjs';
import { InputError } from '../shared/input-error.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { body, json } from './http.mjs';
import { readPresetFile, restoreBundledPresets } from './user-data.mjs';
import { atomicJson, commandFor, folders, listFiles, presetName, validatePreset } from './core.mjs';
export function settingsRoutes({ root, presetsDir, log, runtime, catalog, tela, upscale }) {
  // Concurrent list requests must not observe the gap between quarantine and template restore.
  let listing;
  function presets() {
    return (listing ??= listPresets().finally(() => {
      listing = undefined;
    }));
  }
  async function listPresets() {
    const files = (await fs.readdir(presetsDir)).filter((f) => /^[\w-]+\.json$/.test(f));
    const entries = await Promise.all(
      files.map(async (name) => {
        try {
          return await readPresetFile(root, presetsDir, name, log);
        } catch (error) {
          log('プリセットを読み込めません: ' + name + ' (' + (error.code ?? 'read error') + ')');
          return null;
        }
      }),
    );
    return entries.filter(Boolean);
  }
  async function handle(req, res, url) {
    const route = url.pathname,
      method = req.method;
    const config = runtime.current;
    if (route === '/launcher/upscale' && method === 'GET')
      return json(res, 200, await upscale.settings());
    if (route === '/launcher/upscale' && method === 'PUT')
      return json(res, 200, await upscale.settings(await body(req)));
    if (route === '/launcher/presets' && method === 'POST') {
      await restoreBundledPresets(root, presetsDir);
      return json(res, 200, await listPresets());
    }
    if (route === '/launcher/presets' && method === 'GET') return json(res, 200, await presets());
    if (/^\/launcher\/presets\//.test(route)) {
      const name = presetName(decodeURIComponent(route.slice('/launcher/presets/'.length)));
      const file = path.join(presetsDir, `${name}.json`);
      if (method === 'PUT') {
        const p = validatePreset(await body(req));
        if (p.name !== name) throw new InputError('プリセット名が一致しません');
        await atomicJson(file, p);
        return json(res, 200, p);
      }
      if (method === 'DELETE') {
        if (name === config.defaultPreset || name === tela.preset?.name)
          throw new InputError('既定 / 適用中のプリセットは削除できません');
        await fs.unlink(file);
        return json(res, 200, { ok: true });
      }
    }
    if (route === '/launcher/config') {
      if (method === 'GET') return json(res, 200, runtime.snapshot());
      if (method === 'PUT') return json(res, 200, await runtime.save(await body(req)));
    }
    if (route === '/launcher/preview' && method === 'POST')
      return json(res, 200, await commandFor(config, root, await body(req), undefined, catalog));
    if (route === '/launcher/files' && method === 'GET')
      return json(res, 200, await listFiles(config, root, url.searchParams.get('dir')));
    if (route === '/launcher/validate-path' && method === 'POST') {
      const b = await body(req);
      if (typeof b.path !== 'string' || b.path.includes('\0'))
        throw new InputError('パスが不正です');
      const target = path.resolve(root, b.path);
      try {
        const st = await fs.stat(target);
        const children = [];
        if (st.isDirectory())
          for await (const entry of directoryEntries(target))
            if (entry.isDirectory()) children.push(entry.name);
        return json(res, 200, {
          exists: true,
          type: st.isDirectory() ? 'directory' : 'file',
          path: target,
          folders: children.filter(
            (s) =>
              folders.includes(s) ||
              Object.values(config.folderSources).some((v) => v.split(/[\\/]/)[0] === s),
          ),
        });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return json(res, 200, { exists: false, path: target });
      }
    }
    if (route === '/launcher/browse' && method === 'GET') {
      const target = path.resolve(root, url.searchParams.get('path') || config.comfyModels);
      const dirs = [];
      for await (const entry of directoryEntries(target))
        if (entry.isDirectory()) dirs.push(entry.name);
      dirs.sort();
      return json(res, 200, {
        path: target,
        parent: path.dirname(target),
        directories: dirs,
        folders: dirs.filter((s) => folders.includes(s)),
      });
    }
    return false;
  }
  return { handle, presets };
}
