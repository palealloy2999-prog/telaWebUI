import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startupFailure } from '../launcher/errors.mjs';

test('startup failure preserves engine diagnostics instead of a generic failure', () => {
  const error =
    'tela: encoder.safetensors: checkpoint is NVFP4; pass --quant text=nvfp4 or --quant text=nvfp4a8';
  assert.equal(startupFailure(['loading weights...', error], 1), `tela起動失敗: ${error}`);
  assert.match(
    startupFailure(['CUDA error: out of memory', 'cleanup done'], 1),
    /CUDA error: out of memory/,
  );
});
test('startup failure without a diagnostic reports exit code and bounded log tail', () => {
  assert.match(startupFailure([], 5), /終了コード: 5/);
  const result = startupFailure(['old1', 'old2', 'a', 'b', 'c', 'd', 'e'], 1);
  assert.doesNotMatch(result, /old/);
  assert.match(result, /a\nb\nc\nd\ne/);
});
