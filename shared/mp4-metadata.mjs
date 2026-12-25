// ISO BMFF private UUID extension. Media samples and their offsets remain unchanged.
import { advancedKeys, generationModes, recordKind } from './workspace.mjs';
import { comfyWorkflow } from './comfy-workflow.mjs';
import { upscaleSelection } from './upscale.mjs';
const uuid = Uint8Array.from([
  0x74, 0x65, 0x6c, 0x61, 0x57, 0x65, 0x42, 0x55, 0x89, 0x5e, 0xa2, 0x31, 0x69, 0x02, 0x51, 0x01,
]);
const limit = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const fields = [
  'mode',
  'model',
  'size',
  'frames',
  'seed',
  'seedMode',
  'aspectRatio',
  'megapixels',
  'durationS',
  'steps',
  'cfg',
  'sampler',
  'audio',
  'spark',
  'sheetMegapixels',
  'guideMegapixels',
  'promptNeg',
];
const baseName = (value) =>
  String(value || '')
    .split(/[\\/]/)
    .pop();
const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
export function generationMetadata(job) {
  return normalizeMetadata(job, false);
}
export function normalizeMetadata(job, reading) {
  if (!recordKind(job)) throw Error('Invalid META mode or preset');
  if (typeof job?.prompt !== 'string' || !record(job.params))
    throw new Error('METAの生成設定が不正です');
  const params = Object.fromEntries(
    fields.filter((key) => Object.hasOwn(job.params, key)).map((key) => [key, job.params[key]]),
  );
  if (typeof params.model === 'string') params.model = baseName(params.model);
  if (
    !/^\d+x\d+$/.test(params.size) ||
    !Number.isSafeInteger(params.seed) ||
    params.seed < 0 ||
    !Number.isInteger(params.frames) ||
    params.frames < 1
  )
    throw new Error('METAのサイズ・seed・フレーム数が不正です');
  for (const [key, value] of Object.entries(params)) {
    if (
      !['string', 'number', 'boolean'].includes(typeof value) ||
      (typeof value === 'number' && !Number.isFinite(value))
    )
      throw new Error(`METAの${key}が不正です`);
  }
  if (
    params.mode !== undefined &&
    !generationModes.includes(params.mode) &&
    params.mode !== 'Image'
  )
    throw new Error('METAの生成方式が不正です');
  if (job.params.upscale !== undefined) params.upscale = upscaleSelection(job.params.upscale);
  params.advanced = Object.fromEntries(
    Object.entries(job.params.advanced || {}).filter(
      ([key, value]) => advancedKeys.includes(key) && typeof value === 'string',
    ),
  );
  // Keep the effective numeric shift without exposing any engine flags.
  if (!reading && !params.advanced.shift?.trim() && Array.isArray(job.preset?.extraFlags)) {
    const flags = job.preset.extraFlags;
    const i = flags.findLastIndex((v) => v === '--shift' || String(v).startsWith('--shift='));
    if (i >= 0) {
      const shift = flags[i] === '--shift' ? flags[i + 1] : flags[i].slice(8);
      if (typeof shift === 'string' && /^\d+(?:\.\d+)?\/\d+(?:\.\d+)?$/.test(shift))
        params.advanced.shift = shift;
    }
  }
  const refs = (job.refs || []).map((ref) => ({
    id: String(ref.id || ''),
    name: baseName(ref.name),
    kind: ref.kind,
    ...(ref.kind === 'video' && typeof ref.hasAudio === 'boolean'
      ? { hasAudio: ref.hasAudio }
      : {}),
    enabled: !!ref.enabled,
    bytes: ref.bytes,
    lastModified: ref.lastModified,
    width: ref.width,
    height: ref.height,
    durationS: ref.durationS,
  }));
  if (refs.some((ref) => !['picture', 'video', 'audio'].includes(ref.kind)))
    throw new Error('METAの参照情報が不正です');
  let preset;
  if (job.preset) {
    const p = job.preset;
    if (!record(p.quant) || !Array.isArray(p.loras)) throw new Error('METAのプリセットが不正です');
    preset = {
      name: String(p.name || 'imported'),
      label: String(p.label || 'Imported META'),
      ...(params.mode === 'Image' ? { type: 'image', imageVae: baseName(p.imageVae) } : {}),
      checkpoint: baseName(p.checkpoint),
      textEncoder: baseName(p.textEncoder),
      ...(p.videoVae !== undefined ? { videoVae: baseName(p.videoVae) } : {}),
      ...(p.videoVaeSplit
        ? {
            videoVaeSplit: {
              encoder: baseName(p.videoVaeSplit.encoder),
              decoder: baseName(p.videoVaeSplit.decoder),
            },
          }
        : {}),
      ...(p.audioVae !== undefined ? { audioVae: baseName(p.audioVae) } : {}),
      platoKey: baseName(p.platoKey),
      quant: Object.fromEntries(
        Object.entries(p.quant).filter(([, value]) => typeof value === 'string'),
      ),
      loras: p.loras.map((lora) => ({
        file: baseName(lora.file),
        strength: lora.strength,
        mode: lora.mode,
      })),
      spark: !!p.spark,
      defaults: params,
    };
  }
  const metadata = { format: 'telaWebUI', version: 1, prompt: job.prompt, params, refs, preset };
  // The top-level prompt already holds the full user input for non-LLM jobs.
  if (record(job.draft) && (reading || job.draft.useLlm === true)) {
    const { original, output, useLlm } = job.draft;
    if (
      typeof original !== 'string' ||
      typeof output !== 'string' ||
      typeof useLlm !== 'boolean' ||
      (useLlm ? output : original) !== job.prompt
    )
      throw new Error('METAのプロンプトが不正です');
    metadata.embedDraft = true; // Older readers require this marker to restore both tabs.
    metadata.draft = { original, output, useLlm };
  }
  return metadata;
}
async function boxes(blob) {
  const result = [];
  for (let offset = 0; offset < blob.size;) {
    if (result.length >= 100000 || blob.size - offset < 8)
      throw new Error('MP4のbox構造が不正です');
    const bytes = new Uint8Array(await blob.slice(offset, offset + 32).arrayBuffer());
    const view = new DataView(bytes.buffer);
    const rawSize = view.getUint32(0);
    const type = String.fromCharCode(...bytes.slice(4, 8));
    const header = rawSize === 1 ? 16 : 8;
    if (bytes.length < header) throw new Error('MP4のboxヘッダーが不完全です');
    const largeSize = rawSize === 1 ? view.getBigUint64(8) : BigInt(rawSize || blob.size - offset);
    if (largeSize > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('MP4のboxが大きすぎます');
    const size = Number(largeSize);
    if (size < header || size > blob.size - offset) throw new Error('MP4のboxサイズが不正です');
    const own =
      type === 'uuid' && size >= header + 16 && uuid.every((byte, i) => bytes[header + i] === byte);
    result.push({ offset, size, header, type, own, endless: rawSize === 0 });
    offset += size;
  }
  if (!result.some((box) => box.type === 'ftyp')) throw new Error('MP4のftypがありません');
  return result;
}
function u32(value) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}
function concat(...parts) {
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}
function atom(type, ...parts) {
  const payload = concat(...parts);
  return concat(
    u32(payload.length + 8),
    typeof type === 'string' ? encoder.encode(type) : u32(type),
    payload,
  );
}
const handler = atom(
  'hdlr',
  u32(0),
  u32(0),
  encoder.encode('mdta'),
  new Uint8Array(12),
  encoder.encode('telaWebUI\0'),
);
// ComfyUI's ISO BMFF reader supports a top-level udta. Appending keeps stco/co64 intact.
function workflowBox(metadata) {
  const value = encoder.encode(JSON.stringify(comfyWorkflow(metadata)));
  const keys = atom('keys', u32(0), u32(1), atom('mdta', encoder.encode('workflow')));
  const items = atom('ilst', atom(1, atom('data', u32(1), u32(0), value)));
  return atom('udta', atom('meta', u32(0), handler, keys, items));
}
export async function metadataPlan(blob, job) {
  const parsed = await boxes(blob);
  const metadata = generationMetadata(job);
  const json = encoder.encode(JSON.stringify(metadata));
  if (json.length > limit) throw new Error('METAは2MiB以内にしてください');
  const box = concat(atom('uuid', uuid, json), workflowBox(metadata));
  const last = parsed.at(-1);
  // Replace our trailing pair on re-export, since ComfyUI reads the first udta.
  const previous = parsed.at(-2);
  const start = last.offset + 8 + 8 + 4; // udta and meta headers, version/flags
  const header =
    last.type === 'udta'
      ? new Uint8Array(await blob.slice(start, start + handler.length).arrayBuffer())
      : null;
  const replace =
    previous?.own &&
    last.type === 'udta' &&
    !last.endless &&
    handler.every((byte, i) => byte === header[i]);
  const offset = replace ? previous.offset : blob.size;
  let patch = null;
  if (last.endless) {
    if (last.size > 0xffffffff) throw new Error('サイズ未指定の4GiB超MP4にはMETAを追加できません');
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0, last.size);
    patch = { offset: last.offset, bytes };
  }
  return { box, patch, offset };
}
export async function embedMetadata(blob, job) {
  const { box, patch, offset } = await metadataPlan(blob, job);
  return new Blob(
    patch
      ? [blob.slice(0, patch.offset), patch.bytes, blob.slice(patch.offset + 4), box]
      : [blob.slice(0, offset), box],
    { type: 'video/mp4' },
  );
}
export async function readMetadata(blob) {
  const own = (await boxes(blob)).filter((box) => box.own).at(-1);
  if (!own) return null;
  const start = own.offset + own.header + 16;
  if (own.size - own.header - 16 > limit) throw new Error('METAが2MiBを超えています');
  const value = JSON.parse(
    decoder.decode(await blob.slice(start, own.offset + own.size).arrayBuffer()),
  );
  if (value.format !== 'telaWebUI' || value.version !== 1)
    throw new Error('未対応のMETAバージョンです');
  if (value.params?.mode === 'Image') throw new Error('Invalid video metadata');
  return normalizeMetadata(value, true);
}
