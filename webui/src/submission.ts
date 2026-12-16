import type { GenerateParams, Preset, RefItem, JobRecord, PromptDraft } from './types';
import { assertKind } from '../../shared/workspace.mjs';
import {
  validWorkspaceResolution,
  submissionParams,
  scheduledParams,
  formDefaults,
} from './generation.mjs';
import { workspaceParams, modeRefs, assembleRequest, requestPreview } from './request.mjs';
import { tr } from './i18n.mjs';
type WorkspaceInput =
  | { kind: 'image'; params: GenerateParams & { mode: 'Image'; frames: 1; audio: 'none' } }
  | { kind: 'video'; params: GenerateParams & { mode?: 'T2VA' | 'I2VA' | 'FL2VA' | 'Ref2VA' } };
function checked(params: GenerateParams, preset: Preset, image: boolean): WorkspaceInput {
  const kind = assertKind(params, preset, image ? 'image' : 'video');
  if (!validWorkspaceResolution(params, image)) throw Error(tr('invalidSize'));
  return { kind, params: workspaceParams(params, image) } as WorkspaceInput;
}
export function prepareSubmission(
  input: GenerateParams,
  preset: Preset,
  image: boolean,
  refs: RefItem[],
  prompt: string,
  replay: boolean,
) {
  const workspace = checked(input, preset, image);
  if (workspace.kind === 'image' && refs.some((r) => r.kind !== 'picture'))
    throw Error(tr('invalidInput'));
  const selected = modeRefs(
    refs,
    workspace.params.mode,
    workspace.params.audio,
    workspace.params.frames,
  );
  const formParams = submissionParams(workspace.params, formDefaults(preset.defaults), replay);
  const params = scheduledParams(formParams, preset);
  const payload = assembleRequest(prompt, params, [], selected);
  return { kind: workspace.kind, formParams, params, selected, payload };
}
export function makeRecord(
  inputPrompt: string,
  inputParams: GenerateParams,
  inputDraft: PromptDraft,
  selected: RefItem[],
  payload: unknown,
  preset: Preset,
  version?: string,
  serverGeneration?: number,
): JobRecord {
  return {
    localId: crypto.randomUUID(),
    status: 'submitting',
    progress: 0,
    elapsedS: 0,
    createdAt: Date.now(),
    prompt: inputPrompt,
    draft: inputDraft,
    params: structuredClone(inputParams),
    requestParameters: requestPreview(payload),
    refs: selected.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      enabled: r.enabled,
      sourcePath: r.sourcePath || r.file.webkitRelativePath || r.name,
      hasAudio: r.hasAudio,
      bytes: r.file.size,
      lastModified: r.file.lastModified,
      width: r.width,
      height: r.height,
      durationS: r.durationS,
    })),
    managed: true,
    temporaryAvailable: true,
    presetName: preset.name,
    preset: structuredClone(preset),
    version,
    serverGeneration,
  };
}
