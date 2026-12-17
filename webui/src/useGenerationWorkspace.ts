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
  const restoreMedia = useCallback(
    (saved: SavedGeneration) => {
      if (recordKind(saved) !== (image ? 'image' : 'video')) return;
      const items = restoreGenerationRefs(saved) as RefItem[];
      const references = stores.references.getState();
      // A job result may have been sent here before the first visit.
      references.set([...items, ...references.items]);
      setMissing(saved.missingRefs ?? []);
    },
    [image, stores],
  );
  const restoreSaved = useCallback(
    (saved: SavedGeneration) => {
      if (recordKind(saved) !== (image ? 'image' : 'video')) return;
      const draft =
        saved.draft ??
        originalDraft(image || saved.prompt.trim() ? saved.prompt : sceneTemplate(saved.params));
      restoreMedia(saved);
      stores.form.getState().setParams(saved.params);
      setDraft(draft);
      setGenerationPreset(saved.preset);
      restoredInput.current = true;
    },
    [image, stores, restoreMedia],
  );
  return {
    ...stores,
    restoreSaved,
    restoreMedia,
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
