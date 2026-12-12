export function box(type, payload = new Uint8Array(), size = payload.length + 8) {
  const result = new Uint8Array(payload.length + 8);
  new DataView(result.buffer).setUint32(0, size);
  result.set(new TextEncoder().encode(type), 4);
  result.set(payload, 8);
  return result;
}
export function mp4(endless = false) {
  return new Blob(
    [
      box('ftyp', new TextEncoder().encode('isom\0\0\0\0isommp42')),
      box('mdat', new Uint8Array([1, 2, 3, 4]), endless ? 0 : 12),
    ],
    { type: 'video/mp4' },
  );
}
export const metadataJob = {
  prompt: '日本語のプロンプト 🎬',
  params: {
    size: '128x128',
    frames: 22,
    seed: 42,
    audio: 'generate',
    sampler: 'lcm',
    advanced: { shift: '3' },
  },
  refs: [
    {
      id: 'ref',
      name: 'reference.png',
      kind: 'picture',
      enabled: true,
      bytes: 100,
      lastModified: 123,
    },
  ],
  preset: {
    name: 'test',
    label: 'Test',
    checkpoint: 'model.safetensors',
    quant: { dit: 'auto' },
    loras: [{ file: 'adapter.safetensors', strength: 0.7 }],
    textEncoder: '',
    videoVae: 'video.safetensors',
    audioVae: 'audio.safetensors',
    platoKey: '',
    spark: true,
    extraFlags: ['--vram-budget', '12gb'],
    defaults: {},
  },
};
