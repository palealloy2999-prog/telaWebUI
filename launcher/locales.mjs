import fs from 'node:fs/promises';
import path from 'node:path';

function strings(group) {
  return (
    group &&
    typeof group === 'object' &&
    !Array.isArray(group) &&
    Object.values(group).every((value) => typeof value === 'string')
  );
}

// Read on demand so editing a translation only requires a page reload.
export async function readCatalogs(root) {
  const directory = path.join(root, 'webui', 'src', 'locales');
  const files = await fs.readdir(directory, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const catalogs = new Map();
  for (const entry of files.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    try {
      const data = await fs.readFile(path.join(directory, entry.name), 'utf8');
      const { locale, name, text, help } = JSON.parse(data.replace(/^\uFEFF/, ''));
      if (
        typeof locale !== 'string' ||
        !locale ||
        typeof name !== 'string' ||
        !name.trim() ||
        !strings(text) ||
        !strings(help)
      )
        continue;
      const [code] = Intl.getCanonicalLocales(locale);
      if (!catalogs.has(code)) catalogs.set(code, { locale, name: name.trim(), text, help });
    } catch (error) {
      // A broken optional file must not prevent the other languages from loading.
      console.warn('Skipping ' + entry.name + ': ' + error.message);
    }
  }
  return [...catalogs.values()];
}
