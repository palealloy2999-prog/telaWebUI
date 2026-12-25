import { useState } from 'react';
import { Help } from './Help';
import { advancedTopic, tr } from './i18n.mjs';

// tela v0.5.26. Keep compound values (shift, knots, pins, paths) as strings.
const choices = new Map([
  ['ref-tokens', ['full', 'codec', 'pcrg']],
  ['ref-cache', ['off', 'auto', 'dna']],
  ['step-cache', ['off', 'reuse', 'tea', 'taylor', 'reuse+tea', 'reuse+taylor', 'liteca']],
  ['window-rope', ['local', 'global']],
  ['window-blend', ['auto', 'average', 'pin', 'warmup']],
  ['pix_fmt', ['yuv420p', 'yuv444p']],
  ['remake', ['on', 'off']],
  ['facefix', ['on', 'off']],
]);
const compound = new Set(['ref-tokens', 'ref-cache', 'window-blend']);
const fraction = { min: 0, max: 1, step: 'any' };
const numbers = new Map<string, { min: number; max?: number; step: string | number }>([
  ['spark-warmup', fraction],
  ['window-frames', { min: 0, step: 1 }],
  ['window-overlap', { min: 0, step: 1 }],
  ['denoise', fraction],
  ['keyframe-until', fraction],
  ['crf', { min: 0, max: 51, step: 1 }],
]);

type Props = {
  name: string;
  value: string;
  change: (name: string, value: string) => void;
};

export function AdvancedField({ name, value, change }: Props) {
  const [editing, setEditing] = useState(false);
  const options = choices.get(name);
  const limits = numbers.get(name);
  const unknown = value !== '' && !options?.includes(value);
  const custom = compound.has(name) && (editing || unknown);
  return (
    <>
      <label>
        <Help showQuestion topic={name === 'upscaler' ? 'advancedUpscaler' : advancedTopic(name)}>
          {name}
        </Help>
        {options ? (
          <select
            name={name}
            value={custom ? ':custom' : value}
            onChange={(event) => {
              const next = event.target.value;
              setEditing(next === ':custom');
              if (next !== ':custom') change(name, next);
            }}
          >
            <option value="">{tr('unset')}</option>
            {options.map((option) => (
              <option key={option}>{option}</option>
            ))}
            {compound.has(name) ? (
              <option value=":custom">{tr('manualValue')}</option>
            ) : unknown ? (
              <option value={value}>{value}</option>
            ) : null}
          </select>
        ) : (
          <input
            name={name}
            type={limits ? 'number' : 'text'}
            {...limits}
            placeholder={tr('unset')}
            value={value}
            onChange={(event) => change(name, event.target.value)}
          />
        )}
      </label>
      {custom && (
        <input
          aria-label={name + ' ' + tr('manualValue')}
          value={value}
          onChange={(event) => change(name, event.target.value)}
        />
      )}
    </>
  );
}
