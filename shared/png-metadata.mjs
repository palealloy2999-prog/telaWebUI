import { generationMetadata, normalizeMetadata } from './mp4-metadata.mjs';
import { comfyWorkflow } from './comfy-workflow.mjs';
import { imageKeys } from '../webui/src/request.mjs';
const signature = [137, 80, 78, 71, 13, 10, 26, 10];
const max = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
function crc(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c ^= byte;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
}
function textChunk(key, value) {
  // ASCII JSON is lossless in tEXt, including readers that decode Latin-1.
  const data = encoder.encode(
    'tEXt' +
      key +
      '\0' +
      JSON.stringify(value).replace(
        /[^\x20-\x7e]/g,
        (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'),
      ),
  );
  if (data.length - 4 > max) throw Error('PNG metadata exceeds 2 MiB');
  const chunk = new Uint8Array(data.length + 8),
    v = new DataView(chunk.buffer);
  v.setUint32(0, data.length - 4);
  chunk.set(data, 4);
  v.setUint32(4 + data.length, crc(data));
  return chunk;
}
async function* chunks(blob) {
  const sig = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  if (!signature.every((v, i) => sig[i] === v)) throw Error('Invalid PNG');
  let start = 8;
  for (let i = 0; i < 65536 && start + 12 <= blob.size; i++) {
    const head = new DataView(await blob.slice(start, start + 8).arrayBuffer());
    const end = start + 12 + head.getUint32(0);
    const type = head.getUint32(4);
    if (end > blob.size || (!i && (type !== 0x49484452 || head.getUint32(0) !== 13))) break;
    if (!i) yield { start, end, header: true };
    if (type === 0x49454e44 && end === start + 12) {
      yield { start, end, last: true };
      return;
    }
    if ([0x74455874, 0x69545874, 0x7a545874].includes(type)) {
      const prefix = new Uint8Array(
        await blob.slice(start + 8, Math.min(end - 4, start + 88)).arrayBuffer(),
      );
      const key = String.fromCharCode(...prefix.slice(0, prefix.indexOf(0)));
      yield { start, end, key, text: type === 0x74455874 };
    }
    start = end;
  }
  throw Error('Incomplete PNG');
}
const widgets = {
  UNETLoader: ['unet_name', 'weight_dtype'],
  LoraLoaderModelOnly: ['lora_name', 'strength_model'],
  MiniMaxH3SigmaShift: ['shift_video', 'shift_audio'],
  CLIPLoader: ['clip_name', 'type', 'device'],
  VAEDecode: [],
  VAELoader: ['vae_name'],
  MiniMaxH3ImageConditioning: ['prompt', 'width', 'height'],
  CLIPTextEncode: ['text'],
  LoadImage: ['image'],
  KSamplerSelect: ['sampler_name'],
  ManualSigmas: ['sigmas'],
  BasicScheduler: ['scheduler', 'steps', 'denoise'],
  SamplerCustom: ['add_noise', 'noise_seed', null, 'cfg'],
  SaveImage: ['filename_prefix'],
};
function apiGraph(workflow) {
  const graph = {};
  for (const n of workflow.nodes) {
    if (n.type === 'Note') continue;
    const inputs = {};
    widgets[n.type].forEach((key, i) => {
      if (key) inputs[key] = n.widgets_values[i];
    });
    for (const socket of n.inputs)
      if (socket.link != null) {
        const [, id, slot] = workflow.links[socket.link - 1];
        inputs[socket.name] = [String(id), slot];
      }
    graph[n.id] = { class_type: n.type, inputs };
  }
  return graph;
}
export async function embedPng(blob, job) {
  const meta = generationMetadata(job);
  if (meta.params.mode !== 'Image' || meta.params.frames !== 1)
    throw Error('Invalid image settings');
  const workflow = comfyWorkflow(meta);
  const parts = [];
  let offset = 0;
  for await (const c of chunks(blob)) {
    if (c.header) {
      // Readers such as Pillow expose text before IDAT without decoding the pixels.
      parts.push(
        blob.slice(0, c.end),
        textChunk('telaWebUI', meta),
        textChunk('workflow', workflow),
        textChunk('prompt', apiGraph(workflow)),
      );
      offset = c.end;
    }
    if (c.last) {
      parts.push(blob.slice(offset, c.end));
      return new Blob(parts, { type: 'image/png' });
    }
    if (['telaWebUI', 'workflow', 'prompt'].includes(c.key)) {
      parts.push(blob.slice(offset, c.start));
      offset = c.end;
    }
  }
  throw Error('Invalid PNG');
}
export async function readPng(blob) {
  let result = null;
  for await (const c of chunks(blob)) {
    if (c.key !== 'telaWebUI' || !c.text) continue;
    if (c.end - c.start > max + 12) throw Error('PNG metadata exceeds 2 MiB');
    const data = new Uint8Array(await blob.slice(c.start + 4, c.end).arrayBuffer());
    if (crc(data.subarray(0, -4)) !== new DataView(data.buffer).getUint32(data.length - 4))
      throw Error('PNG metadata CRC mismatch');
    const raw = JSON.parse(decoder.decode(data.subarray(4 + c.key.length + 1, -4)));
    if (
      raw.format !== 'telaWebUI' ||
      raw.version !== 1 ||
      raw.params?.mode !== 'Image' ||
      raw.params.frames !== 1
    )
      throw Error('Invalid image metadata');
    result = normalizeMetadata(raw, true);
    if (result.refs.some((r) => r.kind !== 'picture')) throw Error('Invalid image references');
    result.params.advanced = Object.fromEntries(
      Object.entries(result.params.advanced).filter(([key]) => imageKeys.includes(key)),
    );
  }
  return result;
}
