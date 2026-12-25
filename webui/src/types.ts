export type RefKind = 'picture' | 'video' | 'audio';
export interface RefItem {
  hasAudio?: boolean | null;
  id: string;
  kind: RefKind;
  file: File;
  name: string;
  enabled: boolean;
  thumbUrl: string;
  sourcePath?: string;
  storageKey?: string;
  width?: number;
  height?: number;
  durationS?: number;
}
export interface RefMeta {
  hasAudio?: boolean | null;
  id: string;
  name: string;
  kind: RefKind;
  enabled: boolean;
  sourcePath?: string;
  bytes: number;
  lastModified: number;
  width?: number;
  height?: number;
  durationS?: number;
}
export interface UpscaleSelection {
  model: string;
  vae: string;
  scale: number;
}
export interface UpscaleCatalog {
  folders: { models: string; vaes: string };
  choices: { name: string; fixed: number; decoders: string[] }[];
}
export interface GenerateParams {
  upscale?: UpscaleSelection;
  mode?: string;
  model: string;
  size: string;
  frames: number;
  seed: number;
  seedMode?: 'increment' | 'decrement' | 'random' | 'fix';
  aspectRatio?: string;
  megapixels?: number;
  durationS?: number;
  steps?: number;
  cfg?: number;
  sampler?: string;
  audio: 'generate' | 'forced' | 'none';
  spark?: boolean;
  sheetMegapixels?: number;
  guideMegapixels?: number;
  promptNeg?: string;
  advanced: Record<string, string>;
}
export interface PromptDraft {
  original: string;
  output: string;
  useLlm: boolean;
  source?: string;
}
export interface SavedGeneration {
  missingRefs?: RefMeta[];
  draft?: PromptDraft;
  version: number;
  preset?: Preset;
  prompt: string;
  params: GenerateParams;
  refs: (Omit<RefItem, 'file' | 'thumbUrl'> & { file: Blob; lastModified: number; type: string })[];
}
export interface ImportedMetadata {
  draft?: PromptDraft;
  prompt: string;
  params: GenerateParams;
  refs: RefMeta[];
  preset?: Preset;
}
export interface StoredGeneration extends Omit<SavedGeneration, 'refs' | 'missingRefs'> {
  refs: (Omit<SavedGeneration['refs'][number], 'file'> & {
    storageKey: string;
    storedPath: string;
  })[];
}
export type HistoryLimits = { video: number; image: number };
export interface UserState {
  historyLimits?: HistoryLimits;
  imageGeneration?: StoredGeneration | null;
  generation: StoredGeneration | null;
  history: JobRecord[] | null;
  preferences: {
    autoSave: boolean;
    videoPreview?: boolean;
    embedMetadata?: boolean;
    language?: string;
  } | null;
  locales?: {
    locale: string;
    name: string;
    text: Record<string, string>;
    help: Record<string, string>;
  }[];
}
export interface Preset {
  type?: 'image' | 'video';
  imageVae?: string;
  name: string;
  label: string;
  checkpoint: string;
  quant: Record<string, string>;
  loras: { file: string; strength: number; mode?: string }[];
  textEncoder: string;
  videoVae?: string;
  videoVaeSplit?: { encoder: string; decoder: string };
  audioVae?: string;
  platoKey: string;
  spark: boolean;
  extraFlags: string[];
  defaults: Partial<GenerateParams>;
}
export interface Config {
  saveDirectory?: string;
  imageSaveDirectory?: string;
  telaPath: string;
  webPort: number;
  telaPort: number;
  comfyModels: string;
  defaultPreset: string;
  readyTimeoutMs: number;
  folderSources: Record<string, string>;
  promptAssistant: { enabled: boolean; endpoint: string; model: string; systemPrompt: string };
}
export interface LauncherStatus {
  llm?: { busy: boolean; running: boolean; configured: boolean };
  running: boolean;
  pid: number | null;
  presetName: string | null;
  preset: Preset | null;
  external: boolean;
  busy: boolean;
  lastError: string | null;
  generation: number;
  activeConfig: Config;
  launcherRestartRequired: boolean;
  memory?: {
    cpuUsage?: number;
    ramUsedBytes: number;
    ramTotalBytes: number;
    gpu?: {
      usedMiB?: number;
      totalMiB?: number;
      utilization?: number;
      temperatureC?: number;
    } | null;
  };
}
export interface Health {
  ready: boolean;
  version: string;
  gpu: string;
  vram_free_mb: number;
  vram_total_mb: number;
  jobs_queued: number;
  jobs_in_progress: number;
}
export interface GenerationDefaults {
  steps: number | null;
  cfg: number | null;
  sampler: string | null;
  model: string | null;
}
export interface Model {
  id: string;
  bytes: number;
  format: string;
  upscaler: boolean;
  capabilities: { video: boolean };
  default_fps: number;
}
export interface ModelFile {
  name: string;
  relative: string;
  bytes: number;
  root: string;
  path: string;
}
export interface VideoPreviewMeta {
  available: boolean;
  revision: number;
  single?: boolean;
  frame_width: number;
  frame_height: number;
  frame_count: number;
  fps: number;
  step: number;
  steps: number;
  source?: string;
}
export interface TelaJobResult {
  id: string;
  status: 'queued' | 'in_progress' | 'completed' | 'failed';
  progress: number;
  elapsed_s: number;
  width?: number;
  height?: number;
  frames?: number;
  size?: string;
  error?: { message: string };
  tela?: Record<string, number | boolean>;
}
export interface JobRecord {
  localId: string;
  managed?: boolean;
  historyExcluded?: boolean;
  finishing?: boolean;
  browserSavePending?: boolean;
  embedMetadata?: boolean;
  saveError?: string;
  temporaryAvailable?: boolean;
  livePreview?: VideoPreviewMeta | null;
  telaJobId?: string;
  status: 'submitting' | TelaJobResult['status'];
  progress: number;
  elapsedS: number;
  createdAt: number;
  completedAt?: number;
  draft?: PromptDraft;
  prompt: string;
  params: GenerateParams;
  refs: RefMeta[];
  presetName: string;
  requestParameters?: Record<string, unknown>;
  preset?: Preset;
  version?: string;
  result?: TelaJobResult;
  error?: string;
  savedPath?: string;
  serverGeneration?: number;
  elapsedUpdatedAt?: number;
}
