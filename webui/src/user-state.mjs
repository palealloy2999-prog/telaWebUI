import { restoreResolution } from './generation.mjs';
import { workspaceParams } from './request.mjs';

function snapshot(value, image, records) {
  if (!value?.params) return value;
  const params = workspaceParams(value.params, image);
  return { ...value, params: restoreResolution(params, image, records) };
}

export async function initializeUserState(service, readLegacy) {
  const state = await service.userState();
  const [oldHistory, oldAutoSave, oldGeneration, directory] = await Promise.all([
    state.history === null ? readLegacy('jobs') : undefined,
    state.preferences === null ? readLegacy('autoSave') : undefined,
    state.generation === null ? readLegacy('generation-input') : undefined,
    readLegacy('directory'),
  ]);
  const records = state.history ?? oldHistory ?? [];
  const auto = state.preferences?.autoSave ?? oldAutoSave ?? true;
  const embed = state.preferences?.embedMetadata ?? true;
  if (state.history === null) await service.saveHistory(records);
  if (state.preferences === null)
    await service.savePreferences({ autoSave: auto, embedMetadata: embed });
  let saved;
  let imageGeneration = state.imageGeneration;
  if (state.generation?.preset?.type === 'image') {
    imageGeneration ??= state.generation;
  } else if (state.generation) {
    saved = await service.loadGeneration(snapshot(state.generation, false, records));
  } else if (oldGeneration) {
    saved = snapshot(oldGeneration, false, records);
    await service.saveGeneration(saved);
  }
  return {
    imageGeneration: snapshot(imageGeneration, true, records),
    records,
    limits: state.historyLimits,
    auto,
    embed,
    saved,
    dir: directory,
    language: state.preferences?.language ?? 'ja',
    locales: state.locales ?? [],
  };
}
