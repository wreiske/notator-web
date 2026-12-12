"use client";

import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Check, ChevronDown } from "lucide-react";
import { useAnchoredPopup } from "./useAnchoredPopup";

export interface SearchableSelectOption {
  value: number;
  label: string;
  group?: string;
}

interface SearchableSelectProps {
  options: SearchableSelectOption[];
  value: number;
  onChange: (value: number) => void;
  placeholder?: string;
  ariaLabel?: string;
  id?: string;
}

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = "Search…",
  ariaLabel,
  id,
}: SearchableSelectProps) {
  const generatedId = useId();
  const listId = `${id ?? generatedId}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  // A null query displays the committed value. An empty string shows all options.
  const [query, setQuery] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const open = query !== null;
  const { rootRef, panelRef } = useAnchoredPopup(open ? listId : null, () =>
    setQuery(null),
  );
  const selected = options.find((option) => option.value === value);

  // Keyboard movement must follow the grouped visual order, even if the
  // caller supplied interleaved groups.
  const { groups, visible } = useMemo(() => {
    const terms = query?.toLowerCase().trim().split(/\s+/) ?? [];
    const byGroup = new Map<string, SearchableSelectOption[]>();
    for (const option of options) {
      const group = option.group ?? "";
      const text = `${option.value} ${option.label} ${group}`.toLowerCase();
      if (!terms.every((term) => text.includes(term))) continue;
      if (!byGroup.has(group)) byGroup.set(group, []);
      byGroup.get(group)!.push(option);
    }
    const visible: SearchableSelectOption[] = [];
    const groups = Array.from(byGroup, ([group, items]) => {
      const start = visible.length;
      visible.push(...items);
      return { group, items, start };
    });
    return { groups, visible };
  }, [options, query]);

  useLayoutEffect(() => {
    if (query === null) {
      // The next typed character should replace the label after Enter/Escape.
      if (document.activeElement === inputRef.current)
        inputRef.current?.select();
      return;
    }
    const list = panelRef.current;
    const item = list?.querySelector<HTMLElement>(
      `[data-index="${highlight}"]`,
    );
    if (!list || !item) return;
    // Scroll the list only. scrollIntoView can move the surrounding dialog.
    const header = item.parentElement?.querySelector<HTMLElement>(
      ".searchable-select-group",
    );
    const top =
      item.getBoundingClientRect().top -
      list.getBoundingClientRect().top -
      list.clientTop;
    const bottom = top + item.offsetHeight;
    const inset = header?.offsetHeight ?? 0;
    if (top < inset) list.scrollTop += top - inset;
    else if (bottom > list.clientHeight)
      list.scrollTop += bottom - list.clientHeight;
  }, [highlight, query, panelRef]);

  function expand() {
    const index = visible.findIndex((option) => option.value === value);
    setHighlight(Math.max(index, 0));
    setQuery("");
  }

  function choose(option: SearchableSelectOption) {
    setQuery(null);
    inputRef.current?.focus({ preventScroll: true });
    onChange(option.value);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Tab") {
      setQuery(null);
      return;
    }
    if (!open) {
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        expand();
      } else if (
        !event.ctrlKey &&
        !event.metaKey &&
        (event.key.length === 1 ||
          event.key === "Delete" ||
          event.key === "Backspace")
      ) {
        event.currentTarget.select();
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (visible[highlight]) choose(visible[highlight]);
      return;
    }
    const delta = { ArrowUp: -1, ArrowDown: 1, PageUp: -6, PageDown: 6 }[
      event.key
    ];
    if (delta !== undefined) {
      event.preventDefault();
      setHighlight(
        Math.max(0, Math.min(visible.length - 1, highlight + delta)),
      );
    } else if (!query && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      setHighlight(event.key === "Home" ? 0 : Math.max(0, visible.length - 1));
    }
  }

  return (
    <div className="searchable-select" ref={rootRef} id={id}>
      <input
        ref={inputRef}
        type="text"
        className="searchable-select-input"
        placeholder={placeholder}
        title={selected?.label}
        role="combobox"
        aria-label={ariaLabel ?? placeholder}
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={
          open && visible[highlight] ? `${listId}-opt-${highlight}` : undefined
        }
        value={
          query ?? (selected ? `${selected.value}. ${selected.label}` : "")
        }
        onClick={() => {
          if (!open) expand();
        }}
        onFocus={(event) => {
          if (!open) event.currentTarget.select();
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setHighlight(0);
        }}
        onKeyDown={handleKeyDown}
        autoComplete="off"
        spellCheck={false}
      />
      <button
        type="button"
        tabIndex={-1}
        className="searchable-select-toggle"
        aria-label={open ? "Close options" : "Show options"}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          inputRef.current?.focus({ preventScroll: true });
          if (open) setQuery(null);
          else expand();
        }}
      >
        <ChevronDown
          aria-hidden="true"
          size={14}
          className={open ? "rotate-180" : undefined}
        />
      </button>
      <span className="sr-only" role="status">
        {open && (visible.length ? `${visible.length} options` : "No matches")}
      </span>
      {open && (
        <div
          popover="manual"
          className="notator-popup searchable-select-dropdown"
          ref={panelRef}
          id={listId}
          role="listbox"
          aria-label={ariaLabel ?? placeholder}
          onMouseDown={(event) => event.preventDefault()}
        >
          {!visible.length && (
            <div
              role="option"
              aria-disabled="true"
              aria-selected="false"
              className="searchable-select-empty"
            >
              No matches
            </div>
          )}
          {groups.map(({ group, items, start }) => (
            <div
              key={group}
              role={group ? "group" : undefined}
              aria-label={group || undefined}
            >
              {group && (
                <div aria-hidden="true" className="searchable-select-group">
                  {group}
                </div>
              )}
              {items.map((option, offset) => {
                const index = start + offset;
                return (
                  <div
                    key={option.value}
                    data-index={index}
                    data-highlighted={index === highlight}
                    role="option"
                    aria-selected={option.value === value}
                    id={`${listId}-opt-${index}`}
                    className="searchable-select-option"
                    onClick={() => choose(option)}
                    onPointerMove={(event) => {
                      if (event.pointerType === "mouse") setHighlight(index);
                    }}
                  >
                    <span className="searchable-select-number">
                      {option.value}
                    </span>
                    <span className="min-w-0 flex-1">{option.label}</span>
                    {option.value === value && (
                      <Check aria-hidden="true" size={15} />
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
