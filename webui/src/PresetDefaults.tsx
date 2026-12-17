import { tr } from './i18n.mjs';
import samplers from './generated/samplers.json';
import { FieldHeading } from './SettingsHeading';
import type { PresetEditor } from './usePresetEditor';
export function PresetDefaults({
  image,
  defaultValues,
  defaultSchedule,
  changeDefault,
  defaults,
  setDefaults,
  extra,
  setExtra,
}: PresetEditor['defaultsEditor']) {
  return (
    <>
      <fieldset className="form-defaults">
        <FieldHeading as="legend" topic="defaults">
          Generation Defaults
        </FieldHeading>
        <div className="two-col">
          <div>
            <FieldHeading id="default-steps-heading" topic="steps">
              STEPS
            </FieldHeading>
            <input
              aria-labelledby="default-steps-heading"
              type="number"
              min="1"
              step="1"
              placeholder={image ? 'Auto' : undefined}
              disabled={!!defaultSchedule.knots}
              value={defaultSchedule.knots ? (defaultSchedule.steps ?? '') : defaultValues.steps}
              onChange={(e) =>
                changeDefault('steps', e.target.value === '' ? undefined : Number(e.target.value))
              }
            />
          </div>
          <div>
            <FieldHeading id="default-cfg-heading" topic="cfg">
              CFG
            </FieldHeading>
            <input
              aria-labelledby="default-cfg-heading"
              type="number"
              min="0"
              step="1"
              value={defaultValues.cfg}
              onChange={(e) =>
                changeDefault('cfg', e.target.value === '' ? undefined : Number(e.target.value))
              }
            />
          </div>
        </div>
        <div>
          <FieldHeading id="default-sampler-heading" topic="sampler">
            Sampler
          </FieldHeading>
          <select
            aria-labelledby="default-sampler-heading"
            value={defaultValues.sampler}
            onChange={(e) => changeDefault('sampler', e.target.value)}
          >
            {samplers.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>
        {defaultSchedule.knots && (
          <p className={defaultSchedule.error ? 'inline-warning' : 'hint'}>
            {defaultSchedule.error || 'knots · ' + defaultSchedule.knots}
          </p>
        )}
        <p className="hint">{tr('defaultsHint')}</p>
      </fieldset>
      <ExtraFlags {...{ defaults, setDefaults, extra, setExtra }} />
    </>
  );
}
function ExtraFlags({
  defaults,
  setDefaults,
  extra,
  setExtra,
}: Pick<PresetEditor['defaultsEditor'], 'defaults' | 'setDefaults' | 'extra' | 'setExtra'>) {
  return (
    <details>
      <FieldHeading as="summary" topic="flags">
        Extra Flags / Form Defaults
      </FieldHeading>
      <p className="hint">{tr('flagsHint')}</p>
      <textarea
        aria-label="extraFlags"
        rows={4}
        value={extra}
        onChange={(e) => setExtra(e.target.value)}
      />
      <div>
        <FieldHeading id="form-defaults-heading" topic="form">
          Form Defaults (JSON)
        </FieldHeading>
        <textarea
          aria-labelledby="form-defaults-heading"
          rows={5}
          value={defaults}
          onChange={(e) => setDefaults(e.target.value)}
        />
      </div>
    </details>
  );
}
