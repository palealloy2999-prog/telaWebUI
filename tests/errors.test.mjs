import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { serverError, serverMessages } from '../shared/server-errors.mjs';
import { readResponse, localizeError } from '../webui/src/response.mjs';
import { registerCatalogs, setLocale } from '../webui/src/i18n.mjs';
import { readCatalogs } from '../launcher/locales.mjs';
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

test('each error file covers exactly the server codes and their placeholders', async () => {
  const read = async (name) =>
    JSON.parse(
      await readFile(new URL('../webui/src/locales/' + name + '.json', import.meta.url), 'utf8'),
    );
  const slots = (value) => (value.match(/\{\d+\}/g) ?? []).sort();
  for (const locale of ['ja', 'en', 'zh-CN', 'zh-TW']) {
    const { text } = await read(locale);
    const errors = await read('errors/' + locale);
    assert.deepEqual(Object.keys(errors).sort(), Object.keys(serverMessages).sort());
    for (const [key, message] of Object.entries(errors)) {
      assert.ok(!Object.hasOwn(text, key) && message.trim(), locale + '.' + key);
      assert.deepEqual(slots(message), slots(serverMessages[key]), locale + '.' + key);
    }
  }
});

test('launcher error codes translate in all catalogs and keep old job diagnostics', async (t) => {
  const catalogs = await readCatalogs(fileURLToPath(new URL('../', import.meta.url)));
  registerCatalogs([...catalogs, { locale: 'fr', name: 'Français', text: {}, help: {} }]);
  t.after(() => {
    registerCatalogs([]);
    setLocale('ja');
  });
  for (const [key, template] of Object.entries(serverMessages)) {
    const original = template.replace('{0}', '42').replace('{1}', 'sample');
    const detail = serverError(original);
    assert.equal(detail?.errorCode, key);
    for (const catalog of catalogs.filter((c) =>
      ['ja', 'en', 'zh-CN', 'zh-TW'].includes(c.locale),
    )) {
      setLocale(catalog.locale);
      assert.equal(
        localizeError(original),
        catalog.text[key].replace('{0}', '42').replace('{1}', 'sample'),
      );
    }
  }
  setLocale('fr');
  assert.equal(localizeError('JSONの形式が不正です'), 'JSONの形式が不正です');
  assert.equal(localizeError('invalidSize'), '比率とMpxが不正です');
  setLocale('en');
  await assert.rejects(
    readResponse(Response.json({ error: 'old message', errorCode: 'serverJson' }, { status: 400 })),
    /Invalid JSON/,
  );
  assert.equal(localizeError('CUDA error: test'), 'CUDA error: test');
  assert.equal(localizeError('detail', { errorCode: 'constructor' }), 'detail');
  assert.equal(
    localizeError('キューの件数上限（実行中を含む16件）に達しました'),
    'Queue limit reached (16 jobs including running jobs)',
  );
});
