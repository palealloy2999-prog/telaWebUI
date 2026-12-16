import { presetDisplayName } from './presets.mjs';

const json = (value) => JSON.stringify(value, null, 2);

export function runtimeChanges({ config, draft, mapping }) {
  return json(draft) !== json(config) || mapping !== json(config.folderSources);
}
export function presetChanges({ base, preset, presetQuery, extra, defaults }) {
  return (
    !base ||
    presetQuery !== presetDisplayName(base) ||
    json(preset) !== json(base) ||
    extra !== json(base.extraFlags) ||
    defaults !== json(base.defaults)
  );
}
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
    runtimeDirty: runtimeChanges({ config, draft, mapping }),
    presetDirty: presetChanges({ base, preset, presetQuery, extra, defaults }),
  };
}
