import { tr } from './i18n.mjs';
import { Help } from './Help';
import type { JobRecord, RefItem, GenerateParams, PromptDraft } from './types';
import { referenceTokens, sceneTemplate, refWarnings, modeRefs } from './request.mjs';
import { formDefaults } from './generation.mjs';

type Props = {
  image: boolean;
  params: GenerateParams;
  patch: (values: Partial<GenerateParams>) => void;
  draft: PromptDraft;
  setDraft: (draft: PromptDraft) => void;
  setPrompt: (text: string) => void;
  promptArea: React.RefObject<HTMLTextAreaElement | null>;
  insert: (text: string) => void;
  refs: RefItem[];
  missing: JobRecord['refs'];
  setMissing: (value: JobRecord['refs']) => void;
  llmConfigured: boolean;
  llmBusy: boolean;
  generationBusy: boolean;
  stoppingLlm: boolean;
  executing: boolean;
  executeLlm: () => void;
  sending: boolean;
  ready: boolean;
  queuing: boolean;
  submit: () => void;
  configuredDefaults: ReturnType<typeof formDefaults>;
};
export function PromptPanel({
  image,
  params,
  patch,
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
  sending,
  ready,
  queuing,
  submit,
  configuredDefaults,
}: Props) {
  const prompt = draft.useLlm ? draft.output : draft.original,
    stale = draft.source !== undefined && draft.original !== draft.source,
    template = sceneTemplate(params),
    llmHint = llmConfigured ? undefined : tr('llmSetup'),
    promptRefs = modeRefs(refs, params.mode, params.audio, params.frames),
    warnings = refWarnings(prompt, refs, params);
  return (
    <section className="panel prompt-panel">
      <div className="section-title">
        <h2>
          <Help topic={image ? 'imagePrompt' : 'scene'}>{tr(image ? 'imagePrompt' : 'scene')}</Help>
        </h2>
        <span className="counter">{prompt.length.toLocaleString()} chars</span>
      </div>
      <nav className="prompt-tabs" aria-label={tr('activePrompt')}>
        <button
          className={!draft.useLlm ? 'selected' : ''}
          aria-pressed={!draft.useLlm}
          onClick={() => setDraft({ ...draft, useLlm: false })}
        >
          {tr('input')}
        </button>
        <button
          className={draft.useLlm ? 'selected' : ''}
          disabled={!llmConfigured}
          title={llmHint}
          aria-pressed={draft.useLlm}
          onClick={() => setDraft({ ...draft, useLlm: true })}
        >
          LLM
          {stale && (
            <span className="prompt-stale" title={tr('stale')}>
              {' '}
              ●
            </span>
          )}
        </button>
      </nav>
      <div className="toolbar prompt-tools">
        {!image && !draft.useLlm && (
          <button
            disabled={executing}
            onClick={() => setPrompt(prompt ? `${prompt}\n\n${template}` : template)}
          >
            {tr('template')}
          </button>
        )}
        <button
          className="llm-execute"
          title={llmHint}
          disabled={!llmConfigured || llmBusy || generationBusy || !draft.original.trim()}
          onClick={() => void executeLlm()}
        >
          {llmBusy ? (
            <>
              <span className="status-dot loading" />
              {stoppingLlm ? tr('stopping') : tr('running')}
            </>
          ) : draft.useLlm ? (
            tr('llmAgain')
          ) : (
            tr('llmRun')
          )}
        </button>
      </div>
      {stale && draft.useLlm && <span className="prompt-stale">{tr('stale')}</span>}
      <textarea
        ref={promptArea}
        readOnly={executing}
        aria-label={draft.useLlm ? tr('llmOutput') : tr('input')}
        className="prompt-input"
        spellCheck={false}
        placeholder={tr(image ? 'imagePrompt' : 'sceneHint')}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
      />
      <div className="tokens">
        {referenceTokens(promptRefs, params).map((token) => (
          <button key={token} disabled={executing} onClick={() => insert(token)}>
            {token}
          </button>
        ))}
      </div>
      {warnings.map((w) => (
        <p key={w} className="inline-warning">
          △ {w}
        </p>
      ))}
      {missing.length > 0 && (
        <p className="inline-warning">
          {tr('missing')} {missing.map((r) => r.name).join(', ')}{' '}
          <button onClick={() => setMissing([])}>{tr('keep')}</button>
        </p>
      )}
      <details>
        <summary>
          <Help topic="negative">{tr('negative')}</Help>
        </summary>
        {(params.cfg ?? configuredDefaults.cfg) <= 1 && <p className="hint">{tr('cfgHint')}</p>}
        <textarea
          rows={3}
          value={params.promptNeg || ''}
          onChange={(e) => patch({ promptNeg: e.target.value })}
        />
      </details>
      <div className="generate-actions">
        <span className="hint">
          {tr('use')} <b>{draft.useLlm ? 'LLM' : tr('input')}</b>
        </span>
        <div className="toolbar">
          <button
            className="primary"
            disabled={!ready || sending || llmBusy || !prompt.trim()}
            onClick={() => void submit()}
          >
            {sending ? 'Submitting…' : queuing ? 'Add to Queue' : 'Run'}
          </button>
        </div>
      </div>
    </section>
  );
}
