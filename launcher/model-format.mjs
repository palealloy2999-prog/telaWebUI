import { InputError } from '../shared/input-error.mjs';
import fs from 'node:fs/promises';

export function detectQuant(header, part) {
  const tensor = (key) => (Object.hasOwn(header, key) ? header[key] : undefined);
  const nvfp4 = (base) =>
    tensor(`${base}.weight`)?.dtype === 'U8' &&
    ['F8_E4M3', 'F8_E4M3FN'].includes(tensor(`${base}.weight_scale`)?.dtype) &&
    tensor(`${base}.weight_scale_2`)?.dtype === 'F32';
  const roots =
    part === 'dit' ? ['model.diffusion_model.', ''] : ['model.language_model.', 'model.'];
  for (const root of roots) {
    const base = root + (part === 'dit' ? 'blocks.0.attn.qkv_proj' : 'layers.0.self_attn.qkv_proj');
    const q = root + 'layers.0.self_attn.q_proj';
    if (nvfp4(base) || (part === 'text' && nvfp4(q))) return 'nvfp4';
    if (tensor(`${base}.q_weight`) && (part === 'dit' || tensor(`${base}.w_scale`))) return 'w4a8';
    const dense = tensor(`${part === 'dit' ? base : q}.weight`);
    if (dense?.dtype === 'I8') return 'int8';
    if (dense?.dtype === 'BF16') return 'bf16';
  }
  return null;
}

export async function readModelHeader(file) {
  const handle = await fs.open(file, 'r');
  try {
    const prefix = Buffer.alloc(8);
    if ((await handle.read(prefix, 0, 8, 0)).bytesRead !== 8)
      throw new InputError('safetensorsヘッダーがありません');
    const size = prefix.readBigUInt64LE();
    const stat = await handle.stat();
    if (size < 2n || size > 16n * 1024n * 1024n || size + 8n > BigInt(stat.size))
      throw new InputError('safetensorsヘッダー長が不正');
    const data = Buffer.alloc(Number(size));
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, 8 + offset);
      if (!bytesRead) throw new InputError('safetensorsヘッダーが途中で終わっています');
      offset += bytesRead;
    }
    const header = JSON.parse(data.toString('utf8'));
    if (!header || typeof header !== 'object' || Array.isArray(header))
      throw new InputError('safetensorsヘッダー形式が不正');
    return header;
  } finally {
    await handle.close();
  }
}

export async function readModelQuant(file, part) {
  return detectQuant(await readModelHeader(file), part);
}
