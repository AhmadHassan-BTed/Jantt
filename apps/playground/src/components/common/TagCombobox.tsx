import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  areTagListsEqual,
  commitPendingTagInput,
  filterTagSuggestions,
  normalizeTagsList,
  resolveTagToAdd
} from "@jantt/core";

export interface TagComboboxProps {
  tags: readonly string[];
  existingTags: readonly string[];
  onChange: (nextTags: string[]) => void;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  compact?: boolean;
}

/**
 * Searchable tag picker and creator: clicking opens existing tags below, typing filters
 * matching options while keeping them visible, and leaving unmatched text commits it as a new tag.
 */
export const TagCombobox: React.FC<TagComboboxProps> = ({
  tags,
  existingTags,
  onChange,
  disabled = false,
  placeholder = "Select or type a tag...",
  ariaLabel = "Tags",
  compact = false
}) => {
  const normalizedTags = useMemo(() => normalizeTagsList(tags), [tags]);
  const [draft, setDraft] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  const latestRef = useRef({ normalizedTags, existingTags, onChange, draft, disabled });
  latestRef.current = { normalizedTags, existingTags, onChange, draft, disabled };

  const pool = useMemo(() => {
    const seen = new Map<string, string>();
    for (const tag of [...existingTags, ...normalizedTags]) {
      const clean = tag.trim().replace(/\s+/g, " ");
      if (clean && !seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean);
    }
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  }, [existingTags, normalizedTags]);

  const { matches, canCreate, draftTag } = useMemo(
    () => filterTagSuggestions(pool, normalizedTags, draft),
    [pool, normalizedTags, draft]
  );

  const options = useMemo(
    () => [
      ...matches.map((value) => ({ type: "existing" as const, value })),
      ...(canCreate ? [{ type: "create" as const, value: draftTag }] : [])
    ],
    [matches, canCreate, draftTag]
  );

  const commitDraftText = (rawText: string) => {
    if (disabled || !rawText.trim()) return;
    const next = commitPendingTagInput(latestRef.current.normalizedTags, rawText, pool);
    latestRef.current.draft = "";
    setDraft("");
    setHighlightedIndex(-1);
    if (!areTagListsEqual(next, latestRef.current.normalizedTags)) {
      latestRef.current.normalizedTags = next;
      onChange(next);
    }
  };

  const addSingleTag = (rawValue: string) => {
    if (disabled) return;
    const resolved = resolveTagToAdd(rawValue, pool);
    latestRef.current.draft = "";
    setDraft("");
    setHighlightedIndex(-1);
    if (!resolved) return;
    if (!latestRef.current.normalizedTags.some((t) => t.toLowerCase() === resolved.toLowerCase())) {
      const next = [...latestRef.current.normalizedTags, resolved];
      latestRef.current.normalizedTags = next;
      onChange(next);
    }
  };

  const removeTagAt = (index: number) => {
    if (disabled) return;
    onChange(normalizedTags.filter((_, i) => i !== index));
  };

  // Flush un-entered draft text if component unmounts (e.g. view or note switch) so a kept tag is never lost.
  useEffect(() => {
    return () => {
      const { draft: pending, disabled: isDisabled, normalizedTags: cur, existingTags: ex, onChange: commit } =
        latestRef.current;
      if (isDisabled || !pending.trim()) return;
      const next = commitPendingTagInput(cur, pending, ex);
      if (!areTagListsEqual(next, cur)) commit(next);
    };
  }, []);

  const commitDraftRef = useRef(commitDraftText);
  commitDraftRef.current = commitDraftText;

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        const currentDraft = latestRef.current.draft;
        if (currentDraft.trim()) commitDraftRef.current(currentDraft);
        setIsOpen(false);
        setHighlightedIndex(-1);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [isOpen]);

  const activeOptionId =
    isOpen && highlightedIndex >= 0 && highlightedIndex < options.length
      ? `${listboxId}-opt-${highlightedIndex}`
      : undefined;

  useEffect(() => {
    if (activeOptionId) document.getElementById(activeOptionId)?.scrollIntoView({ block: "nearest" });
  }, [activeOptionId]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) setIsOpen(true);
      if (options.length === 0) return;
      setHighlightedIndex((prev) =>
        e.key === "ArrowDown"
          ? prev < options.length - 1
            ? prev + 1
            : 0
          : prev > 0
            ? prev - 1
            : options.length - 1
      );
    } else if (e.key === "Enter" || e.key === ",") {
      if (draft.trim() || (highlightedIndex >= 0 && highlightedIndex < options.length)) {
        e.preventDefault();
        e.stopPropagation();
        if (highlightedIndex >= 0 && highlightedIndex < options.length) {
          addSingleTag(options[highlightedIndex].value);
        } else {
          commitDraftText(draft);
        }
      }
    } else if (e.key === "Backspace" && !draft && normalizedTags.length > 0) {
      removeTagAt(normalizedTags.length - 1);
    } else if (e.key === "Escape" && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
      setHighlightedIndex(-1);
    }
  };

  return (
    <div
      ref={wrapRef}
      className={`jantt-tag-combobox-wrap ${compact ? "is-compact" : ""}`}
      onBlur={(e) => {
        const nextFocus = e.relatedTarget as Node | null;
        if (nextFocus && wrapRef.current?.contains(nextFocus)) return;
        if (latestRef.current.draft.trim()) commitDraftText(latestRef.current.draft);
        setIsOpen(false);
        setHighlightedIndex(-1);
      }}
    >
      <div
        className={`jantt-tag-combobox ${disabled ? "is-readonly" : ""}`}
        onClick={() => {
          if (disabled) return;
          inputRef.current?.focus();
          setIsOpen(true);
        }}
      >
        <div className="jantt-tag-chips">
          {normalizedTags.length === 0 && disabled ? (
            <span className="jantt-tag-empty-inline">No tags</span>
          ) : (
            normalizedTags.map((tag, index) => (
              <span key={tag} className="jantt-tag-chip">
                <span className="jantt-tag-chip-label">#{tag}</span>
                {!disabled && (
                  <button
                    type="button"
                    className="jantt-tag-chip-remove"
                    aria-label={`Remove tag ${tag}`}
                    title={`Remove tag ${tag}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      removeTagAt(index);
                      inputRef.current?.focus();
                    }}
                  >
                    <X size={10} aria-hidden="true" />
                  </button>
                )}
              </span>
            ))
          )}
        </div>

        {!disabled && (
          <input
            ref={inputRef}
            type="text"
            className="jantt-tag-input"
            role="combobox"
            aria-label={ariaLabel}
            aria-autocomplete="list"
            aria-expanded={isOpen}
            aria-controls={isOpen ? listboxId : undefined}
            aria-activedescendant={activeOptionId}
            placeholder={normalizedTags.length > 0 ? "Add another tag..." : placeholder}
            autoComplete="off"
            value={draft}
            onFocus={() => setIsOpen(true)}
            onChange={(e) => {
              setDraft(e.target.value);
              setHighlightedIndex(-1);
              if (!isOpen) setIsOpen(true);
            }}
            onKeyDown={handleKeyDown}
          />
        )}
      </div>

      {!disabled && isOpen && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={`${ariaLabel} options`}
          className="jantt-tag-dropdown is-inline-dropdown"
          onMouseDown={(e) => e.preventDefault()}
        >
          {options.length === 0 ? (
            <div className="jantt-tag-empty">
              {pool.length === 0
                ? "No existing tags yet — type to add one"
                : "All existing tags are already added — type a new tag"}
            </div>
          ) : (
            options.map((item, idx) => {
              const isHighlighted = idx === highlightedIndex;
              return (
                <button
                  key={`${item.type}:${item.value}`}
                  id={`${listboxId}-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isHighlighted}
                  tabIndex={-1}
                  className={`jantt-tag-option ${item.type === "create" ? "is-create" : ""} ${isHighlighted ? "is-highlighted" : ""}`}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={(e) => {
                    e.stopPropagation();
                    addSingleTag(item.value);
                    inputRef.current?.focus();
                  }}
                >
                  {item.type === "create" ? (
                    <>
                      <span className="jantt-tag-create-badge">+ New tag</span>
                      <span className="jantt-tag-option-label">{item.value}</span>
                    </>
                  ) : (
                    <>
                      <span className="jantt-tag-hash" aria-hidden="true">#</span>
                      <span className="jantt-tag-option-label">{item.value}</span>
                    </>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};

