import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsChanges } from '../webui/src/settings-changes.mjs';
import {
  matchingPreset,
  newPreset,
  newPresetDraft,
  presetDisplayName,
  presetSuggestions,
} from '../webui/src/presets.mjs';

const source = {
  name: 'legacy-id',
  label: '動画設定',
  checkpoint: 'model.safetensors',
  quant: { dit: 'int8' },
  loras: [{ file: 'adapter.safetensors', strength: 0.8 }],
  defaults: { steps: 6 },
  extraFlags: ['--vram-budget', '12gb'],
};
test('runtime and preset changes are tracked separately, including unfinished JSON edits', () => {
  const config = { defaultPreset: source.name, folderSources: {} };
  const initial = {
    config,
    draft: structuredClone(config),
    mapping: '{}',
    base: source,
    preset: structuredClone(source),
    presetQuery: source.label,
    extra: JSON.stringify(source.extraFlags, null, 2),
    defaults: JSON.stringify(source.defaults, null, 2),
  };
  const changes = (edits) => settingsChanges({ ...initial, ...edits });
  assert.deepEqual(changes({}), { runtimeDirty: false, presetDirty: false });
  for (const edit of [
    { preset: { ...source, spark: true } },
    { presetQuery: '別名' },
    { extra: '[' },
    { defaults: '{' },
  ]) {
    assert.deepEqual(changes(edit), { runtimeDirty: false, presetDirty: true });
    assert.deepEqual(changes({ ...edit, mapping: '{' }), { runtimeDirty: true, presetDirty: true });
  }
  const draft = { ...config, defaultPreset: 'other' };
  assert.deepEqual(changes({ draft }), { runtimeDirty: true, presetDirty: false });
  assert.deepEqual(changes({ draft, config: draft, defaults: '{' }), {
    runtimeDirty: false,
    presetDirty: true,
  });
  const saved = { ...source, spark: true };
  assert.deepEqual(changes({ base: saved, preset: saved, mapping: '{' }), {
    runtimeDirty: true,
    presetDirty: false,
  });
});

test('preset picker matches the single visible name and filters suggestions without exposing legacy IDs', () => {
  const presets = [source, { ...source, name: 'other-id', label: 'Portrait' }];
  assert.equal(presetDisplayName(source), '動画設定');
  assert.equal(matchingPreset(presets, ' 動画設定 '), source);
  assert.equal(matchingPreset(presets, 'portrait').name, 'other-id');
  assert.equal(matchingPreset(presets, 'legacy-id'), undefined);
  assert.deepEqual(presetSuggestions(presets, '動画'), [source]);
  assert.equal(presetSuggestions(presets, '').length, 2);
  assert.equal(matchingPreset(presets, '新しい名前'), undefined);
});
test('creating and copying support one Japanese name while preserving existing presets and saved IDs', () => {
  const copied = newPreset(source, ' 動画設定の複製 ', true);
  assert.equal(copied.label, '動画設定の複製');
  assert.match(copied.name, /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/);
  assert.notEqual(copied.name, source.name);
  assert.deepEqual(copied.loras, source.loras);
  copied.loras[0].strength = 0.2;
  assert.equal(source.loras[0].strength, 0.8);
  const created = newPreset(source, '新しい設定');
  assert.deepEqual(created.loras, source.loras);
  assert.equal(created.quant.dit, 'int8');
  assert.equal(source.name, 'legacy-id');
  assert.throws(() => newPreset(source, '   '), /プリセット名/);
  assert.throws(() => newPreset(source, 'あ'.repeat(81)), /80文字/);
});

test('a new draft resets before editing; saving preserves subsequently added LoRAs, weights, modes and quant', () => {
  const draft = newPresetDraft(source);
  assert.deepEqual(draft.loras, []);
  assert.equal(draft.quant.dit, 'auto');
  draft.loras.push({ file: 'new-adapter.safetensors', strength: 0.65, mode: 'branch' });
  draft.quant.dit = 'bf16';
  const saved = newPreset(draft, '新規編集');
  assert.deepEqual(saved.loras, draft.loras);
  assert.deepEqual(saved.quant, draft.quant);
  saved.loras[0].strength = 1;
  assert.equal(draft.loras[0].strength, 0.65);
  assert.deepEqual(source.loras, [{ file: 'adapter.safetensors', strength: 0.8 }]);
});
