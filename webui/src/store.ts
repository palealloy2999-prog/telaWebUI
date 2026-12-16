import { create } from 'zustand';
import type { GenerateParams, JobRecord, RefItem } from './types';
import { resolutionFor, framesForSeconds, formDefaults } from './generation.mjs';
import { defaultsFor } from '../../shared/workspace.mjs';
function commonParams(image: boolean) {
  const dimensions = defaultsFor(image);
  return {
    model: '',
    ...dimensions,
    size: resolutionFor(dimensions.aspectRatio, dimensions.megapixels),
    seed: 1 + Math.floor(Math.random() * 2147483647),
    seedMode: 'fix' as const,
    advanced: {},
  };
}
export const initialParams = (): GenerateParams => ({
  ...commonParams(false),
  mode: 'Ref2VA',
  durationS: 5,
  frames: framesForSeconds(5),
  ...formDefaults(),
  audio: 'generate',
  spark: true,
});
export const initialImageParams = (): GenerateParams => ({
  ...commonParams(true),
  mode: 'Image',
  frames: 1,
  audio: 'none',
  spark: false,
  steps: undefined,
  cfg: 1,
  sampler: 'euler',
});
const refsStore = () =>
  create<{ items: RefItem[]; set: (items: RefItem[]) => void }>((set) => ({
    items: [],
    set: (items) => set({ items }),
  }));
export const useRefs = refsStore(),
  useImageRefs = refsStore();
const formStore = (params: GenerateParams) =>
  create<{
    params: GenerateParams;
    setParams: (params: GenerateParams) => void;
  }>((set) => ({
    params,
    setParams: (params) => set({ params }),
  }));
export const useForm = formStore(initialParams()),
  useImageForm = formStore(initialImageParams());
export function workspaceStores(image: boolean) {
  return image ? { useForm: useImageForm, useRefs: useImageRefs } : { useForm, useRefs };
}
export const useJobs = create<{
  items: JobRecord[];
  loaded: boolean;
  load: (items: JobRecord[]) => void;
  add: (job: JobRecord) => void;
  update: (id: string, patch: Partial<JobRecord>) => void;
}>((set) => ({
  items: [],
  loaded: false,
  load: (items) => set({ items, loaded: true }),
  add: (job) => set((s) => ({ items: [job, ...s.items] })),
  update: (id, patch) =>
    set((s) => ({ items: s.items.map((j) => (j.localId === id ? { ...j, ...patch } : j)) })),
}));
