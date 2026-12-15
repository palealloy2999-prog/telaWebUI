import { create } from 'zustand';
import type { GenerateParams, JobRecord, RefItem } from './types';
import { resolutionFor, framesForSeconds, formDefaults } from './generation.mjs';
export const initialParams = (): GenerateParams => ({
  model: '',
  mode: 'Ref2VA',
  size: resolutionFor('16:9', 0.6),
  aspectRatio: '16:9',
  megapixels: 0.6,
  durationS: 5,
  frames: framesForSeconds(5),
  seed: 1 + Math.floor(Math.random() * 2147483647),
  seedMode: 'fix',
  ...formDefaults(),
  audio: 'generate',
  spark: true,
  advanced: {},
});
export const initialImageParams = (): GenerateParams => ({
  ...initialParams(),
  mode: 'Image',
  aspectRatio: '1:1',
  megapixels: 4,
  size: resolutionFor('1:1', 4),
  durationS: undefined,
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
