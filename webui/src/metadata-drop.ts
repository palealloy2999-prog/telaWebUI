import { readMetadata } from '../../shared/mp4-metadata.mjs';
import type { ImportedMetadata } from './types';

export async function readSettingsMetadata(file: File): Promise<ImportedMetadata | null> {
  if (file.type !== 'video/mp4' && !/\.mp4$/i.test(file.name)) return null;
  return (await readMetadata(file)) as unknown as ImportedMetadata | null;
}
