import { isPendingJob } from '../../shared/job-state.mjs';
import { tr } from './i18n.mjs';
import { recordKind, generationModes } from '../../shared/workspace.mjs';
import { restoreResolution } from './generation.mjs';
import { workspaceParams } from './request.mjs';

// Only the launcher can confirm that a job or its temporary output is still live.
export function restoreHistoryRecord(job) {
  const record = { ...job, temporaryAvailable: false };
  if (job.managed || !isPendingJob(job)) return record;
  record.finishing = false;
  record.browserSavePending = false;
  if (job.status !== 'completed') {
    record.status = 'failed';
    record.error = tr(job.status === 'submitting' ? 'lost' : 'interrupted');
  }
  return record;
}

function snapshot(value, image, records) {
  if (!value?.params) return value;
  if (
    value.params.mode !== undefined &&
    value.params.mode !== 'Image' &&
    !generationModes.includes(value.params.mode)
  )
    return undefined;
  if (
    image &&
    (value.preset?.type === 'video' || (value.params.mode && value.params.mode !== 'Image'))
  )
    return undefined;
  const params = workspaceParams(value.params, image);
  const refs =
    image && Array.isArray(value.refs)
      ? value.refs.filter((r) => r.kind === 'picture')
      : value.refs;
  return { ...value, ...(refs ? { refs } : {}), params: restoreResolution(params, image, records) };
}

export async function initializeUserState(service, readLegacy) {
  const state = await service.userState();
  const errors = [];
  const attempt = async (fn) => {
    try {
      return await fn();
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
      return undefined;
    }
  };
  const failedReads = new Set();
  const optional = (key) =>
    attempt(async () => {
      try {
        return await readLegacy(key);
      } catch (error) {
        failedReads.add(key);
        throw error;
      }
    });
  const [oldHistory, oldAutoSave, oldGeneration, directory] = await Promise.all([
    state.history === null ? optional('jobs') : undefined,
    state.preferences === null ? optional('autoSave') : undefined,
    state.generation === null ? optional('generation-input') : undefined,
    optional('directory'),
  ]);
  const records = (state.history ?? oldHistory ?? [])
    .filter((j) => recordKind(j))
    .map((j) => (j.managed || !j.preset ? j : { ...j, preset: { ...j.preset, extraFlags: [] } }));
  const auto = state.preferences?.autoSave ?? oldAutoSave ?? true;
  const embed = state.preferences?.embedMetadata ?? true;
  if (state.history === null && !failedReads.has('jobs'))
    await attempt(() => service.saveHistory(records.filter((j) => !j.managed)));
  if (state.preferences === null && !failedReads.has('autoSave'))
    await attempt(() => service.savePreferences({ autoSave: auto, embedMetadata: embed }));
  let saved;
  let imageGeneration = state.imageGeneration;
  const misplaced =
    state.generation?.preset?.type === 'image' ||
    (!state.generation?.preset &&
      state.generation?.params?.mode === 'Image' &&
      state.generation?.params?.frames === 1);
  if (misplaced) {
    imageGeneration ??= state.generation;
  } else if (state.generation) {
    const video = snapshot(state.generation, false, records);
    if (video) saved = await attempt(() => service.loadGeneration(video));
  } else if (oldGeneration) {
    saved = snapshot(oldGeneration, false, records);
    if (saved) await attempt(() => service.saveGeneration(saved));
  }
  const corrected = snapshot(imageGeneration, true, records);
  if (
    corrected?.params &&
    corrected.preset?.type === 'image' &&
    (!state.imageGeneration ||
      JSON.stringify(corrected.params) !== JSON.stringify(imageGeneration.params))
  ) {
    await attempt(() => service.saveGeneration?.(corrected));
  }
  return {
    errors,
    imageGeneration: corrected,
    records,
    limits: state.historyLimits,
    auto,
    embed,
    saved,
    dir: directory,
    videoPreview: state.preferences?.videoPreview !== false,
    language: state.preferences?.language ?? 'ja',
    locales: state.locales ?? [],
  };
}
