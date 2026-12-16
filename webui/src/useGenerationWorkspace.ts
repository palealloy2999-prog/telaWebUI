import { useRef, useState, useCallback } from 'react';
import type { JobRecord, PromptDraft, Preset, SavedGeneration, RefItem } from './types';
import type { SaveDirectory } from './storage';
import { workspaceStores } from './store';
import { sceneTemplate } from './request.mjs';
import { restoreGenerationRefs } from './persistence.mjs';
import { recordKind } from '../../shared/workspace.mjs';
export const originalDraft = (original: string): PromptDraft => ({
  original,
  output: '',
  useLlm: false,
});
export function useGenerationWorkspace(image: boolean) {
  const stores = workspaceStores(image);
  const [storedDraft, setDraft] = useState(() =>
    originalDraft(image ? '' : sceneTemplate(stores.form.getState().params)),
  );
  const [generationPreset, setGenerationPreset] = useState<Preset>();
  const [missing, setMissing] = useState<JobRecord['refs']>([]);
  const [directory, setDirectory] = useState<SaveDirectory>();
  const restoredInput = useRef(false),
    initializedPreset = useRef(false);
  const restoreSaved = useCallback(
    (saved: SavedGeneration) => {
      if (recordKind(saved) !== (image ? 'image' : 'video')) return;
      const draft =
        saved.draft ??
        originalDraft(image || saved.prompt.trim() ? saved.prompt : sceneTemplate(saved.params));
      const items = restoreGenerationRefs(saved) as RefItem[];
      stores.references.getState().set(items);
      stores.form.getState().setParams(saved.params);
      setDraft(draft);
      setGenerationPreset(saved.preset);
      restoredInput.current = true;
    },
    [image, stores],
  );
  return {
    ...stores,
    restoreSaved,
    storedDraft,
    setDraft,
    generationPreset,
    setGenerationPreset,
    missing,
    setMissing,
    directory,
    setDirectory,
    restoredInput,
    initializedPreset,
  };
}

export type Workspace = ReturnType<typeof useGenerationWorkspace>;
