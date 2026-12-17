import { SectionTitle } from './SettingsHeading';
import { Help } from './Help';
import { tr } from './i18n.mjs';
import { api } from './api';
import { usePresetEditor, type PresetEditorProps } from './usePresetEditor';
import { PresetModels } from './PresetModels';
import { PresetDefaults } from './PresetDefaults';
import { PresetSelector } from './PresetSelector';
export function PresetSettings(props: PresetEditorProps) {
  const { working, run, status, notify } = props;
  const {
    preset,
    setPreset,
    presetDirty,
    canSave,
    savePreset,
    files,
    selector,
    defaultsEditor,
    command: { preview, setPreview, parsed },
  } = usePresetEditor(props);
  return (
    <section className="panel">
      <SectionTitle title={tr('presets')}>
        <span>
          {presetDirty && <span className="badge">{tr('unsaved')}</span>}
          <Help topic="presets" />
        </span>
      </SectionTitle>
      <PresetSelector selector={selector} working={working} run={run} />
      <PresetModels preset={preset} setPreset={setPreset} files={files} />
      <PresetDefaults {...defaultsEditor} />
      <div className="toolbar">
        <button
          disabled={working}
          onClick={() =>
            run(async () => {
              const cmd = await api.preview(parsed());
              setPreview(
                Object.entries(cmd.env)
                  .map(([k, v]) => `$env:${k}='${v.replaceAll("'", "''")}'`)
                  .join('\n') +
                  '\n& ' +
                  [cmd.executable, ...cmd.argv]
                    .map((v) => `'${v.replaceAll("'", "''")}'`)
                    .join(' '),
              );
            })
          }
        >
          {tr('previewCommand')}
        </button>
        {preview && (
          <button
            onClick={() =>
              run(async () => {
                await navigator.clipboard.writeText(preview);
                notify(tr('copied'));
              })
            }
          >
            {tr('copy')}
          </button>
        )}
      </div>
      {preview && <pre>{preview}</pre>}
      <div className="toolbar actions">
        <button
          className="primary"
          disabled={!presetDirty || !canSave || working || status?.busy}
          onClick={() => void run(savePreset)}
        >
          {tr('save')}
        </button>
      </div>
    </section>
  );
}
