import type { RefKind } from './types';

export function referenceKind(file: Pick<File, 'type' | 'name'>): RefKind | undefined {
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp)$/i.test(file.name))
    return 'picture';
  if (file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv)$/i.test(file.name)) return 'video';
  if (file.type.startsWith('audio/') || /\.(wav|mp3|flac|ogg|m4a)$/i.test(file.name))
    return 'audio';
}

export function pastedMedia(data: DataTransfer): File[] {
  const files = Array.from(data.files);
  if (files.length) return files.filter((file) => referenceKind(file));
  return Array.from(data.items)
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter((file): file is File => !!file && !!referenceKind(file));
}
