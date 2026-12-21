import { InputError } from '../shared/input-error.mjs';
import { validatePreset } from './core.mjs';
import { scheduledParams, validSeed } from '../shared/generation.mjs';
import { validWorkspaceResolution } from '../shared/dimensions.mjs';
import {
  advancedKeys,
  imageKeys,
  workspaceParams,
  assertKind,
  recordKind,
} from '../shared/workspace.mjs';
import { requestPreview } from '../shared/preview.mjs';
const imageOptions = new Set([...imageKeys, 'spark', 'sheet-megapixels']);
const jobOptions = new Set([...advancedKeys, 'spark', 'sheet-megapixels', 'guide-megapixels']);

export function validateJob(b) {
  if (
    !b.record ||
    typeof b.record.localId !== 'string' ||
    !/^[a-zA-Z0-9-]{1,80}$/.test(b.record.localId)
  )
    throw new InputError('ジョブIDが不正です');
  const preset = validatePreset(b.preset);
  if (preset.type === 'image') {
    if (
      b.record.params?.mode !== 'Image' ||
      b.record.params.upscale ||
      b.record.params.audio !== 'none' ||
      b.payload?.frames !== undefined ||
      b.payload?.audio !== undefined ||
      b.payload?.output_format !== 'png' ||
      b.payload?.response_format !== 'url' ||
      b.payload?.image !== undefined ||
      b.record.params.frames !== 1 ||
      !Array.isArray(b.payload?.refs)
    )
      throw new InputError('Invalid image request');
    b.record.params = workspaceParams(b.record.params, true);
    b.payload.response_format = 'url';
    b.payload.output_format = 'png';
    delete b.payload.audio;
    delete b.payload.frames;
  } else if (b.record.params?.mode === 'Image') throw new InputError('Image preset required');
  if (!b.payload || typeof b.payload.prompt !== 'string')
    throw new InputError('生成リクエストが不正です');
  if (
    b.payload.preview !== undefined &&
    (preset.type === 'image' || !['vae:fps=6', 'off'].includes(b.payload.preview))
  )
    throw new InputError('Invalid video preview');
  validSeed(b.payload.seed);
  if (b.payload.seed !== b.record.params?.seed)
    throw new InputError('送信Seedと履歴のSeedが一致しません');
  if (
    !b.record.params ||
    !validWorkspaceResolution(b.record.params, preset.type === 'image') ||
    b.payload.size !== b.record.params.size
  )
    throw new InputError('生成設定と送信する解像度が一致しません');
  const options = b.payload.options ?? [];
  if (
    !Array.isArray(options) ||
    options.some((v) => typeof v !== 'string' || /^(?:--)?(?:seed|steps)=/i.test(v))
  )
    throw new InputError('Seedとstepsは生成設定で指定してください');
  if (
    options.some(
      (value) =>
        !value.includes('=') ||
        !(preset.type === 'image' ? imageOptions : jobOptions).has(value.split('=', 1)[0]),
    )
  )
    throw new InputError('生成リクエストに未対応のオプションが含まれています');
  const explicit = options.findLast((v) => v.startsWith('knots='));
  const params = scheduledParams(
    {
      ...b.record.params,
      advanced: {
        ...b.record.params.advanced,
        ...(explicit ? { knots: explicit.slice(6) } : {}),
      },
    },
    preset,
  );
  if (params.advanced.knots?.trim()) {
    delete b.payload.steps;
    b.payload.options = [
      ...options.filter((v) => !v.startsWith('knots=')),
      'knots=' + params.advanced.knots,
    ];
  } else if (b.payload.steps !== undefined) params.steps = b.payload.steps;
  // Resolve auto quant against the checkpoint actually requested by this job.
  if (b.payload.model)
    preset.checkpoint = validatePreset({ ...preset, checkpoint: b.payload.model }).checkpoint;
  params.model = b.payload.model || '';
  const kind = assertKind(params, preset, b.kind);
  if (b.record.preset && recordKind({ params, preset: b.record.preset }) !== kind)
    throw new InputError('Invalid record preset');
  const refs = b.record.refs ?? [];
  if (
    !Array.isArray(refs) ||
    refs.some(
      (r) =>
        !r ||
        !['picture', 'audio', 'video'].includes(r.kind) ||
        typeof r.enabled !== 'boolean' ||
        (kind === 'image' && r.kind !== 'picture'),
    )
  )
    throw new InputError('Invalid references');
  const active = refs.filter((r) => r.enabled);
  if (!Array.isArray(b.payload.refs) || active.length !== b.payload.refs.length)
    throw new InputError('Reference count mismatch');
  for (const [i, ref] of b.payload.refs.entries()) {
    const media = active[i].kind === 'picture' ? 'image' : active[i].kind;
    const inline = typeof ref === 'string';
    const type = inline ? /^data:([\w.+/-]+);base64,/i.exec(ref)?.[1] : ref?.type;
    if (
      typeof type !== 'string' ||
      !type.startsWith(media + '/') ||
      !/^(image|audio|video)\/[\w.+-]+$/.test(type) ||
      (kind === 'image' && !/^image\/(png|jpeg|webp|bmp)$/i.test(type))
    )
      throw new InputError('Invalid media type');
    if (!inline) b.payload.refs[i] = { storageKey: ref.storageKey, type };
  }
  if (kind === 'video') {
    if (
      !Number.isSafeInteger(params.frames) ||
      params.frames < 1 ||
      params.frames !== b.payload.frames ||
      params.audio !== b.payload.audio ||
      b.payload.output_format !== undefined ||
      b.payload.response_format !== undefined ||
      b.payload.image !== undefined
    )
      throw new InputError('Invalid video request');
    const pictures = active.filter((r) => r.kind === 'picture').length;
    const needed = { T2VA: 0, I2VA: 1, FL2VA: 2 }[params.mode];
    if (needed !== undefined && (pictures !== needed || active.some((r) => r.kind === 'video')))
      throw new InputError('Invalid mode references');
  }

  const record = {
    localId: b.record.localId,
    createdAt: Number.isFinite(b.record.createdAt) ? b.record.createdAt : Date.now(),
    refs,
    draft: b.record.draft,
    prompt: b.payload.prompt,
    params,
    requestParameters: requestPreview({ ...b.payload, refs: b.payload.refs || [] }),
    managed: true,
    preset,
    presetName: preset.name,
    progress: 0,
    elapsedS: 0,
    telaJobId: undefined,
    result: undefined,
    savedPath: undefined,
    error: undefined,
    finishing: false,
    browserSavePending: false,
    saveError: undefined,
    embedMetadata: b.embedMetadata === true,
  };

  return { record, preset, params, options };
}
export function resolveOutput(queue, request, generation) {
  const job = queue.list().find((j) => j.localId === request?.localId);
  if (
    !job ||
    job.status !== 'completed' ||
    job.serverGeneration !== generation ||
    !job.telaJobId ||
    job.telaJobId !== request.telaJobId ||
    recordKind(request) !== recordKind(job)
  )
    throw new InputError('Unknown or expired output');
  return job;
}
