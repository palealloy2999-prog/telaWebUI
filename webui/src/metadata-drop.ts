import { readMetadata } from '../../shared/mp4-metadata.mjs';
import type { ImportedMetadata } from './types';

export async function readSettingsMetadata(file: File): Promise<ImportedMetadata | null> {
  if (file.type !== 'video/mp4' && !/\.mp4$/i.test(file.name)) return null;
  const metadata = (await readMetadata(file)) as unknown as ImportedMetadata | null;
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
