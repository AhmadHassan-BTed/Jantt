import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { DEFAULT_CATEGORY_COLOR } from "@jantt/core";

export interface OptionComboboxItem {
  value: string;
  label: string;
  color?: string;
  subtitle?: string;
  searchTerms?: string[];
}

export interface OptionComboboxProps {
  value: string;
  options: readonly OptionComboboxItem[];
  colored?: boolean;
  allowCreate?: boolean;
  allowClear?: boolean;
  clearLabel?: string;
  createBadgeLabel?: string;
  newOptionColor?: string;
  placeholder?: string;
  emptyText?: string;
  ariaLabel: string;
  className?: string;
  onChange: (nextValue: string) => void;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

/**
 * Searchable single-value combobox (for Categories, Assignees, etc.): clicking opens all existing
 * options below, typing filters matches dynamically, and leaving unmatched text creates a new value.
 */
export const OptionCombobox: React.FC<OptionComboboxProps> = ({
  value,
  options,
  colored = false,
  allowCreate = true,
  allowClear = false,
  clearLabel = "None (clear)",
  createBadgeLabel = "+ New",
  newOptionColor = DEFAULT_CATEGORY_COLOR,
  placeholder = "Select or type...",
  emptyText = "No saved options yet — type a new value",
  ariaLabel,
  className = "",
  onChange
}) => {
  const matchedByValue = useMemo(
    () => options.find((opt) => opt.value === value || opt.value.toLowerCase() === value.trim().toLowerCase()),
    [options, value]
  );

  const [text, setText] = useState(() => matchedByValue?.label ?? value);
  const [isOpen, setIsOpen] = useState(false);
  const [filterActive, setFilterActive] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [coords, setCoords] = useState<MenuCoords>({ top: 0, left: 0, width: 220, maxHeight: 220 });
  const wrapRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  useEffect(() => {
    const resolvedDisplay = matchedByValue?.label ?? value;
    if (!isOpen) setText(resolvedDisplay);
  }, [value, matchedByValue, isOpen]);

  const activeAccent = matchedByValue?.color ?? (text.trim() ? newOptionColor : "#64748B");
  const isNeutral = !colored || (!matchedByValue && !text.trim());

  const renderedEntries = useMemo(() => {
    const draft = text.trim();
    const q = draft.toLowerCase();
    const clearEntry =
      allowClear && (!filterActive || !q) && (value || draft)
        ? [{ kind: "clear" as const, value: "", label: clearLabel, color: "#64748B" }]
        : [];

    if (!filterActive || !q) {
      return [
        ...clearEntry,
        ...options.map((opt) => ({
          kind: "existing" as const,
          value: opt.value,
          label: opt.label,
          color: opt.color || DEFAULT_CATEGORY_COLOR,
          subtitle: opt.subtitle,
          selected: opt.value === value
        }))
      ];
    }

    const prefix: OptionComboboxItem[] = [];
    const substring: OptionComboboxItem[] = [];
    let exactMatch = false;

    for (const opt of options) {
      const labelLower = opt.label.toLowerCase();
      const valLower = opt.value.toLowerCase();
      const extras = (opt.searchTerms || []).map((s) => s.toLowerCase());
      if (labelLower === q || valLower === q || extras.includes(q)) exactMatch = true;

      if (labelLower.startsWith(q) || valLower.startsWith(q) || extras.some((s) => s.startsWith(q))) {
        prefix.push(opt);
      } else if (
        labelLower.includes(q) ||
        valLower.includes(q) ||
        (opt.subtitle && opt.subtitle.toLowerCase().includes(q)) ||
        extras.some((s) => s.includes(q))
      ) {
        substring.push(opt);
      }
    }

    return [
      ...prefix.map((opt) => ({
        kind: "existing" as const,
        value: opt.value,
        label: opt.label,
        color: opt.color || DEFAULT_CATEGORY_COLOR,
        subtitle: opt.subtitle,
        selected: opt.value === value
      })),
      ...substring.map((opt) => ({
        kind: "existing" as const,
        value: opt.value,
        label: opt.label,
        color: opt.color || DEFAULT_CATEGORY_COLOR,
        subtitle: opt.subtitle,
        selected: opt.value === value
      })),
      ...(allowCreate && draft && !exactMatch
        ? [{ kind: "create" as const, value: draft, label: draft, color: newOptionColor }]
        : [])
    ];
  }, [options, text, filterActive, value, allowClear, clearLabel, allowCreate, newOptionColor]);

  const updateCoords = () => {
    const el = boxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.max(rect.width, 200);
    const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
    const vh = typeof window !== "undefined" ? window.innerHeight : 768;
    const spaceBelow = vh - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const openUp = spaceBelow < 155 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(230, openUp ? spaceAbove : spaceBelow));
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    setCoords(
      openUp
        ? { bottom: Math.max(8, vh - rect.top + 4), left, width, maxHeight }
        : { top: rect.bottom + 4, left, width, maxHeight }
    );
  };

  useLayoutEffect(() => {
    if (!isOpen) return;
    updateCoords();
  }, [isOpen, renderedEntries.length]);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setIsOpen(false);
      setFilterActive(false);
      setHighlightedIndex(-1);
    };
    const onScrollOrResize = (e?: Event) => {
      const target = e?.target;
      if (target instanceof Node && menuRef.current?.contains(target)) return;
      updateCoords();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [isOpen]);

  const handleTextChange = (nextText: string) => {
    setText(nextText);
    setFilterActive(true);
    setHighlightedIndex(-1);
    setIsOpen(true);

    const clean = nextText.trim();
    if (!clean) {
      onChange("");
      return;
    }
    const lower = clean.toLowerCase();
    const match = options.find(
      (opt) =>
        opt.value.toLowerCase() === lower ||
        opt.label.toLowerCase() === lower ||
        (opt.searchTerms || []).some((s) => s.toLowerCase() === lower)
    );
    onChange(match ? match.value : clean);
  };

  const pickEntry = (entry: (typeof renderedEntries)[number]) => {
    if (entry.kind === "clear") {
      setText("");
      onChange("");
    } else {
      setText(entry.label);
      onChange(entry.value);
    }
    setIsOpen(false);
    setFilterActive(false);
    setHighlightedIndex(-1);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setFilterActive(false);
        return;
      }
      if (renderedEntries.length === 0) return;
      setHighlightedIndex((prev) =>
        e.key === "ArrowDown"
          ? prev < renderedEntries.length - 1
            ? prev + 1
            : 0
          : prev > 0
            ? prev - 1
            : renderedEntries.length - 1
      );
    } else if (e.key === "Enter" && isOpen && highlightedIndex >= 0) {
      const picked = renderedEntries[highlightedIndex];
      if (picked) {
        e.preventDefault();
        e.stopPropagation();
        pickEntry(picked);
      }
    } else if (e.key === "Escape" && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
      setFilterActive(false);
      setHighlightedIndex(-1);
    }
  };

  const portalTarget =
    typeof document !== "undefined" ? document.querySelector<HTMLElement>(".playground-app") ?? document.body : null;

  const menu = isOpen ? (
    <div
      ref={menuRef}
      id={listboxId}
      role="listbox"
      aria-label={ariaLabel}
      className="jantt-field-dropdown playground-combo-menu"
      style={{
        top: coords.top !== undefined ? `${coords.top}px` : undefined,
        bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
        left: `${coords.left}px`,
        width: `${coords.width}px`,
        maxHeight: `${coords.maxHeight}px`,
        zIndex: 2500
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {renderedEntries.length === 0 ? (
        <div className="jantt-tag-empty">{emptyText}</div>
      ) : (
        renderedEntries.map((entry, idx) => {
          const isHighlighted = idx === highlightedIndex;
          const isSelected = "selected" in entry && Boolean(entry.selected);
          if (entry.kind === "create") {
            return (
              <button
                key={`create:${entry.value}`}
                type="button"
                role="option"
                aria-selected={isHighlighted}
                tabIndex={-1}
                className={`jantt-field-option is-create ${isHighlighted ? "is-highlighted" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHighlightedIndex(idx)}
                onClick={() => pickEntry(entry)}
              >
                <span
                  className="jantt-status-dot"
                  style={{ "--status-accent": entry.color } as React.CSSProperties}
                  aria-hidden="true"
                />
                <span className="jantt-tag-create-badge">{createBadgeLabel}</span>
                <span className="jantt-field-option-label">{entry.label}</span>
              </button>
            );
          }

          if (colored && entry.kind === "existing") {
            return (
              <button
                key={entry.value}
                type="button"
                role="option"
                aria-selected={isSelected || isHighlighted}
                tabIndex={-1}
                className={`jantt-status-option ${isSelected ? "is-selected" : ""} ${isHighlighted ? "is-highlighted" : ""}`}
                style={{ "--status-accent": entry.color } as React.CSSProperties}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHighlightedIndex(idx)}
                onClick={() => pickEntry(entry)}
              >
                <span className="jantt-status-dot" aria-hidden="true" />
                <span className="jantt-status-opt-label">{entry.label}</span>
                {entry.value !== entry.label && <span className="jantt-field-option-hint">{entry.value}</span>}
                {isSelected && <Check size={12} className="jantt-status-check" aria-hidden="true" />}
              </button>
            );
          }

          return (
            <button
              key={`${entry.kind}:${entry.value}`}
              type="button"
              role="option"
              aria-selected={isSelected || isHighlighted}
              tabIndex={-1}
              className={`jantt-field-option ${isSelected ? "is-selected" : ""} ${isHighlighted ? "is-highlighted" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setHighlightedIndex(idx)}
              onClick={() => pickEntry(entry)}
            >
              {entry.kind === "existing" && (
                <span
                  className="jantt-status-dot"
                  style={{ "--status-accent": entry.color } as React.CSSProperties}
                  aria-hidden="true"
                />
              )}
              <span className="jantt-field-option-label">{entry.label}</span>
              {"subtitle" in entry && entry.subtitle && (
                <span className="jantt-field-option-hint">{entry.subtitle}</span>
              )}
              {isSelected && <Check size={12} className="jantt-status-check" aria-hidden="true" />}
            </button>
          );
        })
      )}
    </div>
  ) : null;

  return (
    <div ref={wrapRef} className={`jantt-color-combobox-wrap ${className}`.trim()}>
      <div
        ref={boxRef}
        className={`jantt-color-combobox task-action-combobox ${isNeutral ? "is-neutral" : ""}`}
        style={{ "--combo-accent": activeAccent } as React.CSSProperties}
      >
        {(colored || Boolean(matchedByValue)) && <span className="jantt-color-combobox-dot" aria-hidden="true" />}
        <input
          ref={inputRef}
          type="text"
          className="jantt-color-combobox-input"
          role="combobox"
          aria-label={ariaLabel}
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={isOpen ? listboxId : undefined}
          placeholder={placeholder}
          value={text}
          onFocus={() => {
            setFilterActive(false);
            setIsOpen(true);
          }}
          onClick={() => {
            setFilterActive(false);
            setIsOpen(true);
          }}
          onChange={(e) => handleTextChange(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        <button
          type="button"
          className="jantt-color-combobox-chevron"
          tabIndex={-1}
          aria-label={`Toggle ${ariaLabel} options`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (isOpen) {
              setIsOpen(false);
              setFilterActive(false);
            } else {
              inputRef.current?.focus();
              setFilterActive(false);
              setIsOpen(true);
            }
          }}
        >
          <ChevronDown size={13} aria-hidden="true" />
        </button>
      </div>
      {menu && (portalTarget ? createPortal(menu, portalTarget) : menu)}
    </div>
  );
};
