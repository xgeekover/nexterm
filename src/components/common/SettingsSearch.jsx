import React, { useEffect, useId, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { SETTINGS_SEARCH, listboxKey } from './settingsTree.js';

/**
 * The parts of `title` a search for `query` matched, in order, as
 * `[{ text, match }]`, so an option can draw them stronger: the query where
 * the title holds it (ignoring case and outer spaces), else the letters
 * `fuzzyMatch` found one by one, else nothing (the row matched on its
 * description or key, a command on its id or chord).
 */
export function matchedParts(title, query) {
  const text = String(title ?? '');
  const q = String(query ?? '').trim().toLowerCase();
  const lower = text.toLowerCase();
  // A letter whose lower case is longer (İ) would shift every index after it.
  if (!q || lower.length !== text.length) return [{ text, match: false }];

  const marked = new Array(text.length).fill(false);
  const at = lower.indexOf(q);
  if (at !== -1) {
    for (let i = at; i < at + q.length; i += 1) marked[i] = true;
  } else {
    let next = 0;
    for (let i = 0; i < lower.length && next < q.length; i += 1) {
      if (lower[i] === q[next]) {
        marked[i] = true;
        next += 1;
      }
    }
    if (next < q.length) return [{ text, match: false }];
  }

  const parts = [];
  for (let i = 0; i < text.length; i += 1) {
    const last = parts[parts.length - 1];
    if (last && last.match === marked[i]) last.text += text[i];
    else parts.push({ text: text[i], match: marked[i] });
  }
  return parts;
}

/** How many the search found, as the status line says it. */
export function foundLabel(total) {
  if (!total) return 'No settings match';
  return total === 1 ? '1 result' : `${total} results`;
}

/**
 * The Settings window's search: a field, and while something is typed in it
 * the ranked result list that takes the tree's place (Orca's settings
 * search). An ARIA combobox: the field keeps focus the whole time, Up and
 * Down move the selected option (`listboxKey`; both wrap), and Enter or a
 * click opens the option's page with its row marked (`onPick`). The list
 * cannot be edited; it only takes you there.
 *
 * The field is marked `data-settings-search`, so Escape in it clears what is
 * typed before it closes the window (`settingsWindowKey`).
 *
 * `found` is `rankSettingsResults`'s answer for `query`. `fieldClassName` is
 * the field's frame, which the window gives with its other fields' looks.
 */
export function SettingsSearch({ inputRef, fieldClassName, query, onQueryChange, found, onPick }) {
  const listboxId = useId();
  const listRef = useRef(null);
  const searching = query.trim() !== '';
  const results = searching ? found?.results ?? [] : [];
  const total = searching ? found?.total ?? 0 : 0;
  const hiddenCount = searching ? found?.hiddenCount ?? 0 : 0;
  const open = results.length > 0;

  // The first option is selected, and is again whenever the query changes.
  const [selection, setSelection] = useState({ query, index: 0 });
  const selected = selection.query === query && selection.index < results.length ? selection.index : 0;
  const optionId = (result) => `${listboxId}-${result.kind}-${result.id}`;

  // Keep the selected option in sight as Up and Down move it.
  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [open, selected, query]);

  const onKeyDown = (e) => {
    const action = listboxKey(selected, results.length, e.nativeEvent ?? e);
    if (!action) return;
    e.preventDefault();
    if (action.pick !== undefined) onPick(results[action.pick]);
    else setSelection({ query, index: action.selected });
  };

  return (
    <>
      <div className="flex-shrink-0 p-2">
        <div className={fieldClassName}>
          <Search size={14} className="text-vsc-muted flex-shrink-0" />
          <input
            ref={inputRef}
            type="text"
            {...{ [SETTINGS_SEARCH]: '' }}
            role="combobox"
            aria-label="Search settings"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listboxId}
            aria-activedescendant={open ? optionId(results[selected]) : undefined}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search settings"
            spellCheck={false}
            autoComplete="off"
            className="flex-1 min-w-0 bg-transparent border-none outline-none text-ui text-vsc-fg placeholder:text-vsc-placeholder"
          />
        </div>
      </div>

      {searching && (
        <div className="flex-1 min-h-0 flex flex-col">
          <p role="status" className="flex-shrink-0 m-0 px-3 pb-1 text-ui-sm text-vsc-muted">
            {foundLabel(total)}
          </p>
          <div className="flex-1 min-h-0 overflow-y-auto px-1 pb-2">
            {open && (
              <div ref={listRef} id={listboxId} role="listbox" aria-label="Settings found">
                {results.map((result, index) => {
                  const isSelected = index === selected;
                  return (
                    <div
                      key={`${result.kind}:${result.id}`}
                      id={optionId(result)}
                      role="option"
                      tabIndex={-1}
                      aria-selected={isSelected}
                      data-settings-result={`${result.kind}:${result.id}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPick(result)}
                      className={cn(
                        'px-2 py-1 rounded-control cursor-pointer select-none',
                        isSelected ? 'bg-vsc-selection text-vsc-selection-fg' : 'text-vsc-fg hover:bg-vsc-item-hover'
                      )}
                    >
                      <div className="truncate text-ui">
                        {matchedParts(result.title, query).map((part, i) =>
                          part.match ? (
                            <strong key={i} className={cn('font-semibold', !isSelected && 'text-vsc-accent-text')}>
                              {part.text}
                            </strong>
                          ) : (
                            <span key={i}>{part.text}</span>
                          )
                        )}
                      </div>
                      <div
                        data-settings-result-context=""
                        className={cn('truncate text-ui-sm', isSelected ? 'text-vsc-selection-fg' : 'text-vsc-muted')}
                      >
                        {result.context}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {hiddenCount > 0 && (
              <p data-settings-more="" className="m-0 px-2 pt-1 text-ui-sm text-vsc-muted">
                {hiddenCount} more · keep typing
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export default SettingsSearch;
