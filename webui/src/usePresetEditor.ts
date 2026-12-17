import videoTemplate from '../../defaults/presets/ref2va-int8.json';
import imageTemplate from '../../defaults/presets/minimax-h3-image-int8.json';
import { tr } from './i18n.mjs';
import { useEffect, useEffectEvent, useState } from 'react';
import { matchingPreset, newPreset, newPresetDraft, presetDisplayName } from './presets.mjs';
import { presetChanges } from './settings-changes.mjs';
import { api } from './api';
import { formDefaults, schedule } from './generation.mjs';
import samplers from './generated/samplers.json';
import type { Config, LauncherStatus, ModelFile, Preset } from './types';
const json = (v: unknown) => JSON.stringify(v, null, 2);
function emptyPreset(image: boolean): Preset {
  return {
    ...structuredClone(image ? imageTemplate : videoTemplate),
    name: '',
    label: '',
  } as Preset;
}
export type PresetEditorProps = {
  dirtyChange: (value: boolean) => void;
  working: boolean;
  run: (task: () => Promise<void>) => Promise<void>;
  notify: (s: string) => void;
  config: Config;
  presets: Preset[];
  status?: LauncherStatus;
  onPresetsChange: (p: Preset[]) => void;
  onPresetSaved: (p: Preset) => void;
  importedPreset?: Preset;
};
export function usePresetEditor({
  config,
  presets,
  onPresetsChange,
  onPresetSaved,
  importedPreset,
  notify,
  working,
  dirtyChange,
}: PresetEditorProps) {
  const [preset, setPreset] = useState<Preset>(
    () => presets.find((p) => p.name === config.defaultPreset) || presets[0] || emptyPreset(false),
  );
  const [extra, setExtra] = useState(json(preset.extraFlags)),
    [defaults, setDefaults] = useState(json(preset.defaults));
  const [files, setFiles] = useState<Record<string, ModelFile[]>>({}),
    [preview, setPreview] = useState('');
  const [presetQuery, setPresetQuery] = useState(presetDisplayName(preset));
  const [duplicating, setDuplicating] = useState(false);
  const [editRequest, setEditRequest] = useState(0);
  const image = preset.type === 'image';
  const choices = presets.filter((p) => (p.type === 'image') === image);
  const base = preset.name ? presets.find((p) => p.name === preset.name) : emptyPreset(image);
  const matched = matchingPreset(choices, presetQuery) as Preset | undefined;
  const selected = matched?.name === preset.name ? matched : undefined;
  const canCreate = !!presetQuery.trim() && !matched && !working;
  const canSave = !!selected || canCreate;
  const presetDirty = presetChanges({ base, preset, presetQuery, extra, defaults });
  useEffect(() => dirtyChange(presetDirty), [dirtyChange, presetDirty]);
  useEffect(() => setPreview(''), [config, preset, defaults, extra]);
  useEffect(() => {
    let live = true;
    Promise.all(
      ['diffusion_models', 'loras', 'text_encoders', 'vae', 'plato_keys'].map(
        async (dir) => [dir, await api.files(dir)] as const,
      ),
    )
      .then((rows) => {
        if (live) setFiles(Object.fromEntries(rows));
      })
      .catch((e) => {
        if (live) notify(e.message);
      });
    return () => {
      live = false;
    };
  }, [config, notify]);
  function select(p: Preset) {
    setPresetQuery(presetDisplayName(p));
    setDuplicating(false);
    setPreset(structuredClone(p));
    setExtra(json(p.extraFlags));
    setDefaults(json(p.defaults));
    setPreview('');
  }
  function canDiscard() {
    const changed = presetChanges({
      base,
      preset,
      presetQuery: base ? presetDisplayName(base) : presetQuery,
      extra,
      defaults,
    });
    return (
      !(changed || duplicating || (!preset.name && presetDirty)) || confirm(tr('discardPreset'))
    );
  }
  function choose(next: Preset) {
    if (next.name === preset.name && next.type === preset.type && presetDirty) return;
    if (!canDiscard()) {
      setPresetQuery(presetDisplayName(preset));
      return;
    }
    select(next);
  }
  function changePresetQuery(value: string) {
    setPresetQuery(value);
    const existing = matchingPreset(choices, value) as Preset | undefined;
    if (existing && existing.name !== preset.name) choose(existing);
  }
  // Only an Edit request should trigger selection. Read the current dirty state at that time.
  const selectImported = useEffectEvent(choose);
  useEffect(() => {
    if (importedPreset) selectImported(importedPreset);
  }, [importedPreset]);
  function parsed() {
    const parsedDefaults = parseDefaults();
    const values = { ...parsedDefaults, ...formDefaults(parsedDefaults) };
    if (
      !Number.isInteger(values.steps) ||
      values.steps < 1 ||
      !Number.isFinite(values.cfg) ||
      values.cfg < 0 ||
      !samplers.includes(values.sampler)
    )
      throw new Error(tr('invalidDefaults'));
    if (image && parsedDefaults.steps == null) delete values.steps;
    const next = { ...preset, extraFlags: JSON.parse(extra), defaults: values };
    const { error } = schedule({}, next);
    if (error) throw new Error(error);
    return next;
  }
  function parseDefaults() {
    const value = JSON.parse(defaults);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error(tr('objectRequired'));
    return value;
  }
  let defaultValues = formDefaults();
  let defaultSchedule = schedule({});
  try {
    const values = parseDefaults();
    defaultValues = formDefaults(values);
    if (image && values.steps == null) defaultValues.steps = '';
    defaultSchedule = schedule({}, { defaults: values, extraFlags: JSON.parse(extra) });
  } catch {
    /* Keep invalid JSON editable. */
  }
  function changeDefault(key: string, value: number | string | undefined) {
    try {
      setDefaults(json({ ...parseDefaults(), [key]: value }));
    } catch (e) {
      notify((e as Error).message);
    }
  }
  async function savePreset() {
    if (!canSave) throw new Error(tr('presetRequired'));
    const p = selected ? parsed() : (newPreset(parsed(), presetQuery) as Preset);
    const saved = await api.savePreset(p);
    onPresetSaved(saved);
    select(saved);
    notify(selected ? tr('presetSaved') : duplicating ? tr('duplicated') : tr('created'));
  }

  function switchKind(isImage: boolean) {
    if (image !== isImage)
      choose(presets.find((p) => (p.type === 'image') === isImage) ?? emptyPreset(isImage));
  }
  function startNew() {
    if (!canDiscard()) return;
    setPreset(newPresetDraft(preset));
    setPresetQuery('');
    setDuplicating(false);
    setEditRequest((value) => value + 1);
  }
  function duplicate() {
    setDuplicating(true);
    setPresetQuery(tr('copyName', presetDisplayName(preset)));
    setEditRequest((value) => value + 1);
  }
  async function remove() {
    if (!confirm(tr('deleteConfirm', presetDisplayName(preset)))) return;
    await api.deletePreset(preset.name);
    const next = choices.find((p) => p.name !== preset.name);
    if (next) select(next);
    onPresetsChange(await api.presets());
  }
  async function restoreBundled() {
    if (!canDiscard()) return;
    const restored = await api.restorePresets();
    onPresetsChange(restored);
    const first = restored.find((p) => (p.type === 'image') === image);
    if (first) select(first);
    else throw Error(tr('presetRequired'));
  }
  return {
    preset,
    setPreset,
    presetDirty,
    canSave,
    savePreset,
    selector: {
      image,
      choices,
      selected,
      presetQuery,
      editRequest,
      changePresetQuery,
      choose,
      startNew,
      duplicate,
      remove,
      restoreBundled,
      switchKind,
      canCreate,
      savePreset,
    },
    files,
    defaultsEditor: {
      image,
      defaultValues,
      defaultSchedule,
      changeDefault,
      defaults,
      setDefaults,
      extra,
      setExtra,
    },
    command: { preview, setPreview, parsed },
  };
}
export type PresetEditor = ReturnType<typeof usePresetEditor>;
