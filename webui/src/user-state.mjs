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
  if (state.generation) saved = await service.loadGeneration(state.generation);
  else if (oldGeneration) {
    await service.saveGeneration(oldGeneration);
    saved = oldGeneration;
  }
  return {
    imageGeneration: state.imageGeneration,
    records,
    auto,
    embed,
    saved,
    dir: directory,
    language: state.preferences?.language ?? 'ja',
    locales: state.locales ?? [],
  };
}
