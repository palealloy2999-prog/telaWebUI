import type { JobRecord } from './types';
export const active = (j: JobRecord) => ['submitting', 'queued', 'in_progress'].includes(j.status);
export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));
