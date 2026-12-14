import { tr } from './i18n.mjs';
import { useEffect, useId, useRef, useState } from 'react';
import type { Preset } from './types';
import { presetDisplayName, presetSuggestions } from './presets.mjs';
import './preset-picker.css';

export function PresetPicker({
  value,
  presets,
  disabled,
  editRequest,
  onChange,
  onSelect,
  onCreate,
  onNew,
}: {
  value: string;
  presets: Preset[];
  disabled: boolean;
  editRequest: number;
  onChange: (value: string) => void;
  onSelect: (preset: Preset) => void;
  onCreate: () => void;
  onNew: () => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(true);
  const [active, setActive] = useState(-1);
  useEffect(() => {
    if (!editRequest) return;
    input.current?.focus();
    input.current?.select();
    setOpen(false);
    setActive(-1);
  }, [editRequest]);
  const suggestions = presetSuggestions(presets, showAll ? '' : value) as Preset[];
  const choices: (Preset | null)[] = [null, ...suggestions];
  function choose(preset: Preset | null) {
    if (preset) onSelect(preset);
    else onNew();
    setOpen(false);
    setActive(-1);
  }
  return (
    <div
      className="preset-picker"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <div className="preset-combobox">
        <input
          ref={input}
          aria-label={tr('presetName')}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={id}
          aria-activedescendant={
            open && active >= 0 && active < choices.length ? `${id}-${active}` : undefined
          }
          autoComplete="off"
          maxLength={80}
          value={value}
          disabled={disabled}
          placeholder={tr('presetInput')}
          onFocus={() => {
            setShowAll(true);
            setOpen(true);
            setActive(-1);
          }}
          onChange={(event) => {
            onChange(event.target.value);
            setShowAll(false);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setOpen(true);
              setActive((index) => {
                if (index < 0) return event.key === 'ArrowDown' ? 0 : choices.length - 1;
                return (
                  (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length
                );
              });
            } else if (event.key === 'Enter') {
              event.preventDefault();
              if (open && active >= 0 && active < choices.length) choose(choices[active]);
              else {
                setOpen(false);
                onCreate();
              }
            } else if (event.key === 'Escape') {
              setOpen(false);
              setActive(-1);
            }
          }}
        />
        <button
          type="button"
          disabled={disabled}
          aria-label={tr('presetShow')}
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            input.current?.focus();
            setShowAll(true);
            setOpen(!open);
            setActive(-1);
          }}
        >
          ▾
        </button>
      </div>
      {open && (
        <div id={id} role="listbox" aria-label={tr('presetOptions')} className="preset-suggestions">
          <button
            type="button"
            id={`${id}-0`}
            role="option"
            tabIndex={-1}
            aria-selected={active === 0}
            className={active === 0 ? 'active' : ''}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => setActive(0)}
            onClick={() => choose(null)}
          >
            {tr('create')}
          </button>
          {suggestions.length ? (
            suggestions.map((preset, index) => (
              <button
                type="button"
                key={preset.name}
                id={`${id}-${index + 1}`}
                role="option"
                tabIndex={-1}
                aria-selected={index + 1 === active}
                className={index + 1 === active ? 'active' : ''}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index + 1)}
                onClick={() => choose(preset)}
              >
                {presetDisplayName(preset)}
              </button>
            ))
          ) : (
            <p className="hint">{tr('noMatch')}</p>
          )}
        </div>
      )}
    </div>
  );
}
