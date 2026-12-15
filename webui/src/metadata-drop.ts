import { readPng } from '../../shared/png-metadata.mjs';
import { readMetadata } from '../../shared/mp4-metadata.mjs';
import type { ImportedMetadata } from './types';

export async function readSettingsMetadata(
  file: File,
  image = false,
): Promise<ImportedMetadata | null> {
  if (
    image
      ? file.type !== 'image/png' && !/\.png$/i.test(file.name)
      : file.type !== 'video/mp4' && !/\.mp4$/i.test(file.name)
  )
    return null;
  const metadata = (image
    ? await readPng(file)
    : await readMetadata(file)) as unknown as ImportedMetadata | null;
  if (metadata?.preset) {
    metadata.preset = {
      ...metadata.preset,
      name: 'meta-' + crypto.randomUUID(),
      label: 'META · ' + metadata.preset.label,
      extraFlags: [],
    };
  }
  return metadata;
}
