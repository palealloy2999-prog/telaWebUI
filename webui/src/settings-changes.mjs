import { presetDisplayName } from './presets.mjs';

const json = (value) => JSON.stringify(value, null, 2);

// Compare the editable JSON as text so an unfinished edit stays local to its panel.
export function settingsChanges({
  config,
  draft,
  mapping,
  base,
  preset,
  presetQuery,
  extra,
  defaults,
}) {
  return {
    runtimeDirty: json(draft) !== json(config) || mapping !== json(config.folderSources),
    presetDirty:
      !base ||
      presetQuery !== presetDisplayName(base) ||
      json(preset) !== json(base) ||
      extra !== json(base.extraFlags) ||
      defaults !== json(base.defaults),
  };
}
