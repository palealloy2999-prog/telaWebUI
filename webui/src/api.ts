import { recordKind } from '../../shared/workspace.mjs';
import { uiFetch } from './session';
import { tr } from './i18n.mjs';
import type {
  Config,
  UpscaleSelection,
  Health,
  LauncherStatus,
  Model,
  ModelFile,
  Preset,
  TelaVideo,
  GenerationDefaults,
  JobRecord,
  SavedGeneration,
  StoredGeneration,
  UserState,
} from './types';
export async function request<T>(url: string, method = 'GET', data?: unknown): Promise<T> {
  const response = await uiFetch(url, {
    method,
    headers: data === undefined ? {} : { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const json = await response.json();
  if (!response.ok)
    throw new Error(
      typeof json.error === 'string' ? json.error : json.error?.message || response.statusText,
    );
  return json as T;
}
const referenceUploads = new WeakMap<Blob, Promise<string>>();
let historyWrites: Promise<unknown> = Promise.resolve();
let preferenceWrites: Promise<unknown> = Promise.resolve();
async function uploadReference(file: Blob) {
  let upload = referenceUploads.get(file);
  if (!upload) {
    upload = (async () => {
      if (file.size > 256 * 1024 * 1024) throw new Error(tr('refLimit'));
      const response = await uiFetch('/launcher/references', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
      });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || tr('refSave'));
      return value.storageKey as string;
    })().catch((error) => {
      referenceUploads.delete(file);
      throw error;
    });
    referenceUploads.set(file, upload);
  }
  return upload;
}
export const api = {
  jobs: () => request<JobRecord[]>('/launcher/jobs'),
  enqueue: (
    record: JobRecord,
    preset: Preset,
    payload: unknown,
    autoSave: boolean,
    embedMetadata: boolean,
    kind: 'image' | 'video',
  ) =>
    request<JobRecord>('/launcher/jobs', 'POST', {
      kind,
      record,
      preset,
      payload,
      autoSave,
      embedMetadata,
    }),
  cancelQueued: (id: string) => request(`/launcher/jobs/${encodeURIComponent(id)}`, 'DELETE'),
  browserSaved: (id: string, savedPath?: string, error?: string) =>
    request(`/launcher/jobs/${encodeURIComponent(id)}/saved`, 'POST', { savedPath, error }),
  userState: () => request<UserState>('/launcher/user-state?locales=1'),
  saveHistory: (history: JobRecord[]) => {
    historyWrites = historyWrites
      .catch(() => undefined)
      .then(() => request('/launcher/history', 'PUT', history));
    return historyWrites;
  },
  savePreferences: (
    preferences: { autoSave: boolean; embedMetadata?: boolean } | { language: string },
  ) => {
    preferenceWrites = preferenceWrites
      .catch(() => undefined)
      .then(() => request('/launcher/preferences', 'PUT', preferences));
    return preferenceWrites;
  },
  saveGeneration: async (snapshot: SavedGeneration, kind = recordKind(snapshot)) => {
    const refs = await Promise.all(
      snapshot.refs.map(async ({ file, ...meta }) => ({
        ...meta,
        storageKey: meta.storageKey || (await uploadReference(file)),
      })),
    );
    return request<StoredGeneration>('/launcher/generation', 'PUT', {
      ...snapshot,
      kind,
      refs,
    });
  },
  loadGeneration: async (snapshot: StoredGeneration): Promise<SavedGeneration> => {
    const refs = await Promise.all(
      snapshot.refs.map(async (ref) => {
        const response = await uiFetch(`/launcher/references/${ref.storageKey}`);
        if (!response.ok) throw new Error(tr('refRestore', ref.name));
        return { ...ref, file: await response.blob() };
      }),
    );
    return { ...snapshot, refs };
  },
  saveOutput: (job: JobRecord, embedMetadata: boolean) =>
    request<{ savedPath: string }>('/launcher/save-output', 'POST', { job, embedMetadata }),
  health: () => request<Health>('/tela/health'),
  defaults: (model: string) =>
    request<GenerationDefaults>(`/launcher/defaults?model=${encodeURIComponent(model)}`),
  models: async (): Promise<Model[]> => {
    try {
      return (await request<{ data: Model[] }>('/tela/v1/models')).data.filter(
        (m) => m.capabilities?.video && !m.upscaler,
      );
    } catch {
      const files = await request<ModelFile[]>('/launcher/files?dir=diffusion_models');
      return files.map((file) => ({
        id: file.name,
        bytes: file.bytes,
        format: 'safetensors',
        upscaler: false,
        capabilities: { video: true },
        default_fps: 24,
      }));
    }
  },
  status: () => request<LauncherStatus>('/launcher/status'),
  config: () => request<Config>('/launcher/config'),
  saveConfig: (config: Config) => request<Config>('/launcher/config', 'PUT', config),
  presets: () => request<Preset[]>('/launcher/presets'),
  savePreset: (p: Preset) =>
    request<Preset>(`/launcher/presets/${encodeURIComponent(p.name)}`, 'PUT', p),
  deletePreset: (name: string) =>
    request(`/launcher/presets/${encodeURIComponent(name)}`, 'DELETE'),
  files: (dir: string) => request<ModelFile[]>(`/launcher/files?dir=${encodeURIComponent(dir)}`),
  preview: (p: Preset) =>
    request<{ executable: string; argv: string[]; env: Record<string, string> }>(
      '/launcher/preview',
      'POST',
      p,
    ),
  restart: (p: Preset, force: boolean, upscale?: UpscaleSelection) =>
    request<LauncherStatus>('/launcher/restart', 'POST', { preset: p, force, upscale }),
  stop: (force: boolean) => request<LauncherStatus>('/launcher/stop', 'POST', { force }),
  logs: () => request<{ lines: string[] }>('/launcher/logs?tail=250'),
  free: () => request('/tela/free', 'POST', {}),
  submit: (data: unknown) => request<TelaVideo>('/tela/v1/videos', 'POST', data),
  video: (id: string) => request<TelaVideo>(`/tela/v1/videos/${encodeURIComponent(id)}`),
  cancel: (id: string) => request(`/tela/v1/videos/${encodeURIComponent(id)}`, 'DELETE'),
  content: (id: string, image = false) =>
    `/tela/v1/${image ? 'images' : 'videos'}/${encodeURIComponent(id)}/content`,
  savedContent: (id: string) => `/launcher/saved-videos/${encodeURIComponent(id)}`,
  events: (id: string, update: (v: TelaVideo) => void, error: () => void) => {
    const stream = new EventSource(`/tela/v1/videos/${encodeURIComponent(id)}/events`);
    for (const type of ['progress', 'completed', 'failed'])
      stream.addEventListener(type, (e) => {
        update(JSON.parse((e as MessageEvent).data));
        if (type !== 'progress') stream.close();
      });
    stream.onerror = error;
    return () => stream.close();
  },
};
export const toDataUri = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(tr('readFailed', file.name)));
    reader.readAsDataURL(file);
  });
