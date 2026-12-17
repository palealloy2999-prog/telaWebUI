import { tr } from './i18n.mjs';
import { PresetPicker } from './PresetPicker';
import type { PresetEditor, PresetEditorProps } from './usePresetEditor';
export function PresetSelector({
  selector,
  working,
  run,
}: Pick<PresetEditorProps, 'working' | 'run'> & Pick<PresetEditor, 'selector'>) {
  const {
    image,
    choices,
    selected,
    presetQuery,
    editRequest,
    changePresetQuery,
    choose,
    startNew,
    duplicate,
    remove,
    restoreBundled,
    switchKind,
    canCreate,
    savePreset,
  } = selector;
  return (
    <>
      {!choices.length && (
        <div className="toolbar">
          <span>{tr('noPresetHint')}</span>
          <button disabled={working} onClick={() => run(restoreBundled)}>
            {tr('restoreBundled')}
          </button>
        </div>
      )}
      <nav className="prompt-tabs">
        {[false, true].map((isImage) => {
          return (
            <button
              key={String(isImage)}
              className={isImage === image ? 'selected' : ''}
              disabled={working}
              onClick={() => {
                switchKind(isImage);
              }}
            >
              {tr(isImage ? 'imageTab' : 'generate')}
            </button>
          );
        })}
      </nav>
      <div className="toolbar">
        <PresetPicker
          value={presetQuery}
          presets={choices}
          disabled={working}
          editRequest={editRequest}
          onChange={changePresetQuery}
          onSelect={choose}
          onNew={startNew}
          onCreate={() => {
            if (canCreate) void run(savePreset);
          }}
        />
        <button disabled={!selected || working} onClick={duplicate}>
          {tr('duplicate')}
        </button>
        <button disabled={!selected || working || choices.length < 2} onClick={() => run(remove)}>
          {tr('remove')}
        </button>
      </div>
    </>
  );
}
