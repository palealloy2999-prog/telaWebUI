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
}: {
  value: string;
  presets: Preset[];
  disabled: boolean;
  editRequest: number;
  onChange: (value: string) => void;
  onSelect: (preset: Preset) => void;
  onCreate: () => void;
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
  function choose(preset: Preset) {
    onSelect(preset);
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
          aria-label="プリセット名"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={id}
          aria-activedescendant={
            open && active >= 0 && suggestions[active] ? `${id}-${active}` : undefined
          }
          autoComplete="off"
          maxLength={80}
          value={value}
          disabled={disabled}
          placeholder="プリセット名を入力・選択"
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
                if (!suggestions.length) return -1;
                if (index < 0) return event.key === 'ArrowDown' ? 0 : suggestions.length - 1;
                return (
                  (index + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) %
                  suggestions.length
                );
              });
            } else if (event.key === 'Enter') {
              event.preventDefault();
              if (open && active >= 0 && suggestions[active]) choose(suggestions[active]);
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
          aria-label="プリセット候補を表示"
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
        <div id={id} role="listbox" aria-label="プリセット候補" className="preset-suggestions">
          {suggestions.length ? (
            suggestions.map((preset, index) => (
              <button
                type="button"
                key={preset.name}
                id={`${id}-${index}`}
                role="option"
                tabIndex={-1}
                aria-selected={index === active}
                className={index === active ? 'active' : ''}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(preset)}
              >
                {presetDisplayName(preset)}
              </button>
            ))
          ) : (
            <p className="hint">一致するプリセットはありません</p>
          )}
        </div>
      )}
    </div>
  );
}
