import { isPendingJob } from '../../shared/job-state.mjs';
import { errorMessage } from './ui-utils';
import { useState, useMemo, useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { useJobs, initialParams, initialImageParams } from './store';
import { tr } from './i18n.mjs';
import { originalDraft } from './useGenerationWorkspace';
import { upscaleProblem } from './Upscale';
import type { GenerationContext } from './useAppSession';
import type { GenerateParams, ImportedMetadata, JobRecord, RefItem } from './types';
import { prepareRestore } from './restore.mjs';
import { prepareSubmission, makeRecord } from './submission';
import { withVideoPreview } from './video-preview.mjs';
import { api, request } from './api';
import { captureGeneration } from './persistence.mjs';
import { promptContext, switchTemplate } from './request.mjs';

export function useGenerationActions(
  context: GenerationContext,
  switching: boolean,
  notify: (s: string) => void,
) {
  const {
    workspace,
    status,
    refreshStatus,
    health,
    loadPreset,
    inputLoaded,
    upscaleCatalog,
    videoPreview,
    autoSave,
    embedMetadata,
    jobs,
    submitting,
    image,
  } = context;
  const {
    storedDraft,
    setDraft,
    generationPreset,
    missing,
    setMissing,
    form,
    references,
    restoredInput,
  } = workspace;
  const { params, setParams } = useStore(form);
  const refs = useStore(references, (s) => s.items);
  const [sending, setSending] = useState(false);
  const llmConfigured = !!status?.llm?.configured;
  const draft =
    !llmConfigured && storedDraft.useLlm ? { ...storedDraft, useLlm: false } : storedDraft;
  useEffect(() => {
    if (status?.llm?.configured === false && storedDraft.useLlm)
      setDraft((current) => ({ ...current, useLlm: false }));
  }, [status?.llm?.configured, storedDraft.useLlm, setDraft]);
  const [executing, setExecuting] = useState(false);
  const [stoppingLlm, setStoppingLlm] = useState(false);
  const llmBusy = executing || stoppingLlm || !!status?.llm?.busy;
  const prompt = draft.useLlm ? draft.output : draft.original;
  function setPrompt(value: string) {
    setDraft(draft.useLlm ? { ...draft, output: value } : { ...draft, original: value });
  }
  const promptArea = useRef<HTMLTextAreaElement>(null);
  const llmContext = useMemo(() => promptContext(params, refs), [params, refs]);
  function patch(patch: Partial<GenerateParams>) {
    const next = { ...params, ...patch };
    if (patch.mode !== undefined || patch.frames !== undefined) {
      setDraft((current) => ({
        ...current,
        original: switchTemplate(current.original, params, next),
      }));
    }
    setParams(next);
  }
  function changeAdvanced(key: string, value: string) {
    const advanced = { ...params.advanced };
    if (value) advanced[key] = value;
    else delete advanced[key];
    patch({ advanced });
  }
  function insert(text: string) {
    const textarea = promptArea.current,
      start = textarea?.selectionStart ?? prompt.length,
      end = textarea?.selectionEnd ?? start;
    setPrompt(prompt.slice(0, start) + text + prompt.slice(end));
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(start + text.length, start + text.length);
    });
  }
  function applyRestore(source: ImportedMetadata, metadata = false) {
    const plan = prepareRestore(
      source,
      references.getState().items,
      image,
      jobs,
      metadata ? (image ? initialImageParams() : initialParams()) : undefined,
      metadata
        ? (missing: JobRecord['refs']) =>
            confirm(tr('restoreMissing', missing.map((r) => r.name).join(', ')))
        : undefined,
    );
    if (plan.preset) loadPreset(plan.preset, true);
    setDraft(plan.draft);
    setParams(plan.params);
    setMissing(plan.absent);
    references.getState().set(plan.items);
    restoredInput.current = true;
    if (metadata) notify(tr('metaRestored') + (plan.absent.length ? ' ' + tr('addMissing') : ''));
    return plan.matched as RefItem[];
  }
  function restore(job: JobRecord) {
    try {
      return applyRestore(job);
    } catch (error) {
      notify(errorMessage(error));
      return null;
    }
  }
  async function submit(job?: JobRecord) {
    if (sending || !inputLoaded || llmBusy) return;
    const inputDraft = job ? (job.draft ?? originalDraft(job.prompt)) : draft;
    let inputRefs = references.getState().items,
      inputParams = structuredClone(form.getState().params),
      inputPrompt = prompt;
    if (job) {
      const restored = restore(job);
      if (!restored) return;
      inputRefs = restored;
      inputParams = job.params;
      inputPrompt = job.prompt;
    } else if (missing.length && !confirm(tr('missingConfirm'))) return;
    setSending(true);
    let record: JobRecord | undefined;
    try {
      const preset = job?.preset || generationPreset;
      if (inputParams.upscale) {
        const issue = upscaleProblem(inputParams.upscale, upscaleCatalog);
        if (issue) throw new Error(issue);
      }
      if (!preset) throw new Error(tr('loadPreset'));
      const {
        formParams,
        selected,
        kind,
        params: effective,
        payload: prepared,
      } = prepareSubmission(inputParams, preset, image, inputRefs, inputPrompt, !!job);
      inputParams = effective;
      const enabled = selected.filter((r) => r.enabled);
      const estimated =
        enabled.reduce((sum, r) => sum + Math.ceil(r.file.size / 3) * 4 + 200, 0) +
        inputPrompt.length * 4;
      if (estimated > 256 * 1024 * 1024) throw new Error(tr('largeRefs'));
      if (estimated > 220 * 1024 * 1024 && !confirm(tr('largeConfirm'))) return;
      const saved = await api.saveGeneration(
        {
          ...captureGeneration(inputPrompt, formParams, inputRefs),
          draft: inputDraft,
          preset,
        },
        kind,
      );
      const payload = {
        ...prepared,
        refs: saved.refs.flatMap(({ storageKey, type }, i) =>
          selected[i].enabled ? [{ storageKey, type }] : [],
        ),
      };
      record = makeRecord(
        inputPrompt,
        inputParams,
        inputDraft,
        selected,
        payload,
        preset,
        health?.version,
        status?.generation,
      );
      submitting.current = record;
      useJobs.getState().add(record);
      const requestPayload = withVideoPreview(payload, kind, videoPreview);
      const queued = await api.enqueue(
        record,
        preset,
        requestPayload,
        autoSave,
        embedMetadata,
        kind,
      );
      if (!job) {
        const latest = form.getState().params;
        if (latest.seed === params.seed && latest.seedMode === params.seedMode)
          setParams({ ...latest, seed: formParams.seed });
      }
      if (useJobs.getState().items.includes(record))
        useJobs.getState().update(record.localId, queued);
      setMissing((current) => (current === missing ? [] : current));
      notify(tr('queued'));
    } catch (e) {
      if (record && useJobs.getState().items.includes(record))
        useJobs.getState().update(record.localId, { status: 'failed', error: errorMessage(e) });
      notify(errorMessage(e));
    } finally {
      submitting.current = undefined;
      setSending(false);
    }
  }
  const generationBusy = !!(
    sending ||
    switching ||
    status?.busy ||
    health?.jobs_in_progress ||
    health?.jobs_queued ||
    jobs.some(isPendingJob)
  );
  async function executeLlm() {
    if (!llmConfigured || llmBusy || generationBusy || !draft.original.trim()) return;
    setExecuting(true);
    try {
      const { output } = await request<{ output: string }>('/launcher/llm/run', 'POST', {
        input: draft.original,
        context: llmContext,
      });
      setDraft((current) =>
        current.original === draft.original && current.output === draft.output
          ? { original: draft.original, output, useLlm: true, source: draft.original }
          : current,
      );
    } catch (e) {
      notify(errorMessage(e));
    } finally {
      setExecuting(false);
      void refreshStatus().catch(() => {});
    }
  }
  async function stopLlm() {
    setStoppingLlm(true);
    try {
      await request('/launcher/llm/stop', 'POST', {});
      await refreshStatus();
    } catch (e) {
      notify(errorMessage(e));
    } finally {
      setStoppingLlm(false);
    }
  }

  return {
    params,
    patch,
    changeAdvanced,
    applyRestore,
    restore,
    submit,
    sending,
    llmBusy,
    stoppingLlm,
    executing,
    stopLlm,
    llmContext,
    promptProps: {
      draft,
      setDraft,
      setPrompt,
      promptArea,
      insert,
      refs,
      missing,
      setMissing,
      llmConfigured,
      llmBusy,
      generationBusy,
      stoppingLlm,
      executing,
      executeLlm,
    },
  };
}
