import { tr } from './i18n.mjs';
import { formDefaults } from './generation.mjs';

export function presetInputs(params, preset) {
  const { steps, cfg, sampler } = formDefaults(preset.defaults);
  return {
    ...params,
    model: '',
    steps: preset.type === 'image' ? preset.defaults.steps : steps,
    cfg,
    sampler,
    spark: preset.spark,
  };
}

export function isActivePreset(active, saved) {
  return active?.name === saved.name && (active.type === 'image') === (saved.type === 'image');
}

export const presetDisplayName = (preset) => preset.label || preset.name;
const normalized = (value) => value.trim().toLocaleLowerCase();
export function matchingPreset(presets, value) {
  return presets.find((preset) => normalized(presetDisplayName(preset)) === normalized(value));
}
export function presetSuggestions(presets, value) {
  return presets.filter((preset) =>
    normalized(presetDisplayName(preset)).includes(normalized(value)),
  );
}
export function newPresetDraft(source) {
  return {
    ...structuredClone(source),
    loras: [],
    quant: { dit: 'auto', text: 'auto', 'vae-video-dec': 'auto' },
  };
}
export function newPreset(source, label) {
  label = label.trim();
  if (!label || label.length > 80) throw new Error(tr('invalidName'));
  return {
    ...structuredClone(source),
    name: `preset-${crypto.randomUUID()}`,
    label,
  };
}
