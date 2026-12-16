import { InputError } from '../shared/input-error.mjs';
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { referenceFile } from './user-data.mjs';

const limit = 256 * 1024 * 1024;

// Keep Content-Length for native servers without chunked request support.
// Only the small JSON envelope and file descriptors are retained between reads.
export async function referenceBody(userDir, payload, kind) {
  const { refs, ...data } = payload;
  const field = kind === 'image' ? 'image' : 'refs';
  const header = Buffer.from(JSON.stringify(data).slice(0, -1) + ',"' + field + '":[');
  const parts = [];
  let length = header.length + 2;
  for (const ref of refs) {
    if (parts.length) length++;
    if (typeof ref === 'string') {
      const inline = Buffer.from(JSON.stringify(ref));
      parts.push({ inline });
      length += inline.length;
    } else {
      const file = await referenceFile(userDir, ref.storageKey);
      const { size } = await fs.stat(file);
      const prefix = Buffer.from('"data:' + ref.type + ';base64,');
      length += prefix.length + 4 * Math.ceil(size / 3) + 1;
      parts.push({ prefix, size, key: ref.storageKey });
    }
    if (length > limit) throw new InputError('参照を含む送信データが256 MiBを超えています');
  }
  async function* stream() {
    yield header;
    for (const [i, part] of parts.entries()) {
      if (i) yield Buffer.from(',');
      if (part.inline) {
        yield part.inline;
        continue;
      }
      yield part.prefix;
      const handle = await fs.open(await referenceFile(userDir, part.key), 'r');
      try {
        const hash = createHash('sha256');
        const block = Buffer.allocUnsafe(3 * 32768);
        // Fill each block even on short reads so only the last one needs padding.
        for (let left = part.size; left > 0;) {
          const count = Math.min(left, block.length);
          let offset = 0;
          while (offset < count) {
            const { bytesRead } = await handle.read(block, offset, count - offset);
            if (!bytesRead) throw new InputError('参照ファイルが途中で切れています');
            offset += bytesRead;
          }
          hash.update(block.subarray(0, count));
          yield Buffer.from(block.toString('base64', 0, count));
          left -= count;
        }
        if (hash.digest('hex') !== part.key || (await handle.stat()).size !== part.size)
          throw new InputError('参照ファイルが変更されました');
      } finally {
        await handle.close();
      }
      yield Buffer.from('"');
    }
    yield Buffer.from(']}');
  }
  return { length, stream };
}
