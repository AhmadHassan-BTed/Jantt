import { useI18n } from "../../i18n/I18nProvider";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Ban, Check, ChevronDown, Search, X } from "lucide-react";

export interface SearchablePickerOption {
  key: string;
  label: string;
  color?: string;
  count?: number;
  group?: string;
  oppositeBadge?: "Included" | "Excluded" | null;
  conflict?: boolean;
}

export interface SearchableMultiSelectPickerProps {
  mode: "include" | "exclude";
  options: readonly SearchablePickerOption[];
  selectedKeys: readonly string[];
  onToggleKey: (key: string) => void;
  onClearAll?: () => void;
  placeholder: string;
  pluralLabel: string;
  searchPlaceholder: string;
  emptySearchText?: string;
  resetRowLabel?: string;
  resetRowCount?: number;
  triggerAriaLabel: string;
  searchAriaLabel: string;
  listAriaLabel: string;
  selectedPillsAriaLabel: string;
  keyEquals?: (a: string, b: string) => boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Leaves out every task count (per option, reset row and selected pills) for a view-only viewer of a plan with meta.hideCounts. */
  hideCounts?: boolean;
}

const defaultKeyEquals = (a: string, b: string) => a === b;

export const SearchableMultiSelectPicker: React.FC<SearchableMultiSelectPickerProps> = ({
  mode,
  options,
  selectedKeys,
  onToggleKey,
  onClearAll,
  placeholder,
  pluralLabel,
  searchPlaceholder,
  emptySearchText,
  resetRowLabel,
  resetRowCount,
  triggerAriaLabel,
  searchAriaLabel,
  listAriaLabel,
  selectedPillsAriaLabel,
  keyEquals = defaultKeyEquals,
  defaultOpen = false,
  onOpenChange,
  hideCounts = false
}) => {
  const { t } = useI18n();
  const isExclude = mode === "exclude";
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const [query, setQuery] = useState("");
  const anchorRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const prevOpenRef = useRef(open);
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const [popupStyle, setPopupStyle] = useState<React.CSSProperties>({});
  const [listMaxHeight, setListMaxHeight] = useState<number>(220);

  useEffect(() => {
    if (prevOpenRef.current !== open) {
      prevOpenRef.current = open;
      onOpenChange?.(open);
    }
  }, [open, onOpenChange]);

  const isKeySelected = useCallback(
    (optKey: string) => selectedKeys.some((sel) => keyEquals(sel, optKey)),
    [selectedKeys, keyEquals]
  );

  const selectedOptions = useMemo(() => {
    const matched: SearchablePickerOption[] = [];
    for (const selKey of selectedKeys) {
      const found = options.find((opt) => keyEquals(opt.key, selKey));
      if (found) {
        matched.push(found);
      } else {
        matched.push({ key: selKey, label: selKey });
      }
    }
    return matched;
  }, [options, selectedKeys, keyEquals]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^#+/, "");
    if (!q) return options;
    return options.filter((opt) => opt.label.toLowerCase().replace(/^#+/, "").includes(q));
  }, [options, query]);

  const updatePosition = useCallback(() => {
    if (!open || !triggerRef.current) return;
    const appHost = triggerRef.current.closest<HTMLElement>(".playground-app");
    if (!appHost) {
      setPortalHost(null);
      setPopupStyle({});
      setListMaxHeight(220);
      return;
    }
    setPortalHost(appHost);
    const rect = triggerRef.current.getBoundingClientRect();
    const scrollParent = triggerRef.current.closest<HTMLElement>(".toolbar-popover-body, .prompt-modal-body");
    if (scrollParent) {
      const parentRect = scrollParent.getBoundingClientRect();
      if (rect.bottom < parentRect.top || rect.top > parentRect.bottom) {
        setOpen(false);
        return;
      }
    }
    const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
    const vh = typeof window !== "undefined" ? window.innerHeight : 768;
    const width = Math.min(Math.max(rect.width || 256, 256), Math.max(200, vw - 16));
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    const spaceBelow = vh - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const openUp = spaceBelow < 185 && spaceAbove > spaceBelow;
    const availHeight = openUp ? spaceAbove : spaceBelow;
    setListMaxHeight(Math.max(104, Math.min(220, availHeight - 58)));
    const popupMaxHeight = Math.max(140, Math.min(300, availHeight - 4));
    if (openUp) {
      setPopupStyle({
        position: "fixed",
        left,
        right: "auto",
        top: "auto",
        width,
        bottom: Math.max(8, vh - rect.top + 4),
        maxHeight: popupMaxHeight,
        zIndex: 11500
      });
    } else {
      setPopupStyle({
        position: "fixed",
        left,
        right: "auto",
        bottom: "auto",
        width,
        top: Math.max(8, rect.bottom + 4),
        maxHeight: popupMaxHeight,
        zIndex: 11500
      });
    }
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition, selectedKeys.length]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true });
    });
    const handlePointerDown = (e: Event) => {
      const target = e.target as Node | null;
      if (
        popupRef.current &&
        popupRef.current.contains(target)
      ) {
        return;
      }
      if (triggerRef.current && triggerRef.current.contains(target)) {
        return;
      }
      if (target instanceof Element && target.closest('[data-rule-add-bar="true"]')) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleScrollOrResize = (e: Event) => {
      const target = e.target as Node | null;
      if (target && popupRef.current && popupRef.current.contains(target)) {
        return;
      }
      updatePosition();
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("scroll", handleScrollOrResize, true);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("scroll", handleScrollOrResize, true);
    };
  }, [open, updatePosition]);

  const activeCount = selectedOptions.length;
  const hasConflict = selectedOptions.some((opt) => Boolean(opt.conflict));
  const triggerDotColor = activeCount === 1 ? selectedOptions[0]?.color : undefined;
  const triggerLabel =
    activeCount === 0
      ? placeholder
      : activeCount === 1
      ? selectedOptions[0].label
      : t("rules.pickerSelected", { count: activeCount, label: pluralLabel });

  const triggerClassName = [
    "toolbar-picker-trigger",
    open ? "is-open" : "",
    isExclude && activeCount === 0 ? "is-placeholder" : "",
    activeCount > 0 ? "is-active" : "",
    isExclude && activeCount > 0 ? "is-exclusion-active" : "",
    hasConflict ? "has-conflict" : ""
  ]
    .filter(Boolean)
    .join(" ");

  const popupContent = open ? (
    <div
      ref={popupRef}
      data-nested-picker-popup="true"
      className={`toolbar-popover-card toolbar-picker-popup${isExclude ? " is-exclude" : ""}`}
      role="dialog"
      aria-label={t("rules.pickerMenu", { label: triggerAriaLabel })}
      style={portalHost ? popupStyle : undefined}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus();
        }
      }}
    >
      <div className="toolbar-picker-search-wrap">
        <Search size={12} className="toolbar-picker-search-icon" aria-hidden="true" />
        <input
          ref={searchInputRef}
          type="text"
          className="toolbar-picker-search-input"
          placeholder={searchPlaceholder}
          aria-label={searchAriaLabel}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
            }
          }}
        />
        {query && (
          <button
            type="button"
            className="toolbar-picker-search-clear"
            aria-label={t("rules.clearSearch")}
            onClick={() => {
              setQuery("");
              searchInputRef.current?.focus();
            }}
          >
            <X size={11} />
          </button>
        )}
      </div>

      <div
        className="toolbar-picker-list-scroll toolbar-category-list"
        role="group"
        aria-label={listAriaLabel}
        style={portalHost ? { maxHeight: listMaxHeight } : undefined}
      >
        {resetRowLabel && !query.trim() && (
          <button
            type="button"
            className={`toolbar-category-row${activeCount === 0 ? (isExclude ? " is-neutral-selected" : " is-selected") : ""}`}
            aria-pressed={activeCount === 0}
            onClick={() => onClearAll?.()}
          >
            <span className="toolbar-category-row-main">
              {isExclude ? (
                <Ban size={11} className="toolbar-picker-reset-ban" aria-hidden="true" />
              ) : (
                <span className="toolbar-cat-dot is-all" aria-hidden="true" />
              )}
              <span className="toolbar-category-row-label">{resetRowLabel}</span>
            </span>
            <span className="toolbar-category-row-right">
              {typeof resetRowCount === "number" && !hideCounts && (
                <span className="toolbar-category-row-count">{resetRowCount}</span>
              )}
              <span className="toolbar-category-check" aria-hidden="true">
                {activeCount === 0 && <Check size={12} strokeWidth={2.5} />}
              </span>
            </span>
          </button>
        )}

        {filteredOptions.map((opt, idx) => {
          const active = isKeySelected(opt.key);
          const prevGroup = idx > 0 ? filteredOptions[idx - 1].group : undefined;
          const showGroupHeader = Boolean(opt.group && opt.group !== prevGroup);
          return (
            <React.Fragment key={opt.key}>
              {showGroupHeader && (
                <div className="toolbar-picker-group-label" role="presentation">
                  {opt.group}
                </div>
              )}
              <button
                type="button"
                className={`toolbar-category-row${
                  active ? (isExclude ? " is-excluded-selected" : " is-selected") : ""
                }${opt.conflict ? " has-conflict" : ""}`}
                aria-pressed={active}
                onClick={() => onToggleKey(opt.key)}
              >
                <span className="toolbar-category-row-main">
                  {opt.color && (
                    <span className="toolbar-cat-dot" style={{ background: opt.color }} aria-hidden="true" />
                  )}
                  <span className="toolbar-category-row-label">{opt.label}</span>
                  {opt.oppositeBadge && (
                    <span
                      className={`toolbar-cat-opposite-tag ${
                        opt.oppositeBadge === "Excluded" ? "is-exclude" : "is-include"
                      }`}
                    >
                      {t(opt.oppositeBadge === "Excluded" ? "rules.excluded" : "rules.included")}
                    </span>
                  )}
                </span>
                <span className="toolbar-category-row-right">
                  {typeof opt.count === "number" && !hideCounts && (
                    <span className="toolbar-category-row-count">{opt.count}</span>
                  )}
                  <span className={`toolbar-category-check${isExclude ? " is-exclude" : ""}`} aria-hidden="true">
                    {active && (isExclude ? <Ban size={12} strokeWidth={2.5} /> : <Check size={12} strokeWidth={2.5} />)}
                  </span>
                </span>
              </button>
            </React.Fragment>
          );
        })}

        {filteredOptions.length === 0 && (
          <div className="toolbar-picker-empty" role="status">
            {emptySearchText || `No matching ${pluralLabel.toLowerCase()}`}
          </div>
        )}
      </div>
    </div>
  ) : null;

  return (
    <div ref={anchorRef} className="toolbar-picker-anchor">
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        onClick={() => setOpen((prev) => !prev)}
        aria-label={triggerAriaLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <span className="toolbar-picker-trigger-main">
          {triggerDotColor ? (
            <span className="toolbar-cat-dot" style={{ background: triggerDotColor }} aria-hidden="true" />
          ) : isExclude && activeCount > 0 ? (
            <Ban size={12} style={{ color: "#F43F5E", flexShrink: 0 }} aria-hidden="true" />
          ) : null}
          <span className="toolbar-picker-trigger-label">{triggerLabel}</span>
          {activeCount > 0 && (
            <span className={`toolbar-badge-count${isExclude ? " is-exclude" : ""}`}>
              {isExclude ? `−${activeCount}` : activeCount}
            </span>
          )}
        </span>
        <ChevronDown
          size={13}
          strokeWidth={2.2}
          className={`toolbar-picker-chevron ${open ? "is-open" : ""}`}
          aria-hidden="true"
        />
      </button>

      {selectedOptions.length > 0 && (
        <div className="toolbar-picker-selected-pills" role="group" aria-label={selectedPillsAriaLabel}>
          {selectedOptions.map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={`toolbar-category-pill${isExclude ? " is-excluded" : " is-active"}${
                opt.conflict ? " has-conflict" : ""
              }`}
              onClick={() => onToggleKey(opt.key)}
              title={isExclude ? `Remove excluded ${opt.label}` : `Remove ${opt.label}`}
              aria-label={isExclude ? `Remove excluded ${opt.label}` : `Remove ${opt.label}`}
            >
              {opt.color && (
                <span className="toolbar-cat-dot" style={{ background: opt.color }} aria-hidden="true" />
              )}
              <span>{opt.label}</span>
              {typeof opt.count === "number" && !hideCounts && (
                <span className="toolbar-category-pill-count">{opt.count}</span>
              )}
              <X size={10} strokeWidth={2.5} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}

      {popupContent && (portalHost ? createPortal(popupContent, portalHost) : popupContent)}
    </div>
  );
};
