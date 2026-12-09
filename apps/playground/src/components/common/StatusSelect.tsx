import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../i18n/I18nProvider";
import { taskStatusLabel } from "../../i18n/status";
import { Check, ChevronDown } from "lucide-react";
import { WORKFLOW_STATUS_OPTIONS, getTaskStatusMeta } from "@jantt/core";

/** One status a picker offers (a built-in or one of the board's own). */
export interface StatusSelectOption {
  id: string;
  label: string;
  color: string;
  /** The status is automatic ("until ready"): shown with a hint in the menu. */
  automatic?: boolean;
}

export interface StatusSelectProps {
  value: string;
  /** The statuses offered, in order (default: the built-ins). Pass the board's registry options. */
  options?: ReadonlyArray<StatusSelectOption>;
  /** What the closed control shows instead of the option's own label/color (an automatic status resolved now). */
  display?: { label: string; color: string; title?: string };
  disabled?: boolean;
  optionPrefix?: string;
  ariaLabel: string;
  title?: string;
  className?: string;
  onChange: (status: string) => void;
}

/** A built-in status still carrying its default English label is shown in the UI language; a board's own label is shown as written. */
function builtInLabel(t: Parameters<typeof taskStatusLabel>[0], opt: StatusSelectOption): string {
  const meta = getTaskStatusMeta(opt.id);
  return meta.isKnown && opt.label === meta.label ? taskStatusLabel(t, opt.id) : opt.label;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  minWidth: number;
  maxHeight: number;
}

/**
 * Accessible colored status dropdown where both the selected trigger button and every menu
 * option render with semantic status colors across light and dark themes.
 */
export const StatusSelect: React.FC<StatusSelectProps> = ({
  value,
  disabled = false,
  optionPrefix = "",
  ariaLabel,
  title,
  className = "kanban-status-select",
  options: offered,
  display,
  onChange
}) => {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [coords, setCoords] = useState<MenuCoords>({ top: 0, left: 0, minWidth: 160, maxHeight: 240 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const options = useMemo(() => {
    const base: ReadonlyArray<StatusSelectOption> = offered ?? WORKFLOW_STATUS_OPTIONS;
    const known = base.some((opt) => opt.id === value);
    const list: Array<StatusSelectOption & { isUnknown?: boolean }> = base.map((opt) => ({
      id: opt.id,
      label: builtInLabel(t, opt),
      color: opt.color,
      automatic: opt.automatic
    }));
    if (!known && value) {
      list.unshift({ id: value, label: value, color: getTaskStatusMeta(value).color, isUnknown: true });
    }
    return list;
  }, [value, offered, t]);

  const currentMeta = getTaskStatusMeta(value);
  const selectedOption = options.find((opt) => opt.id === value);
  const selectedLabel = display?.label ?? selectedOption?.label ?? currentMeta.label;
  const selectedColor = display?.color ?? selectedOption?.color ?? currentMeta.color;

  const updateCoords = () => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const minWidth = Math.max(rect.width, 165);
    const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
    const vh = typeof window !== "undefined" ? window.innerHeight : 768;
    const spaceBelow = vh - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const openUp = spaceBelow < 165 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(250, openUp ? spaceAbove : spaceBelow));
    const left = Math.max(8, Math.min(rect.left, vw - minWidth - 8));

    setCoords(
      openUp
        ? { bottom: Math.max(8, vh - rect.top + 4), left, minWidth, maxHeight }
        : { top: rect.bottom + 4, left, minWidth, maxHeight }
    );
  };

  useLayoutEffect(() => {
    if (!open) return;
    updateCoords();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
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
  }, [open]);

  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled, open]);

  const openMenu = () => {
    if (disabled) return;
    const currentIdx = Math.max(0, options.findIndex((o) => o.id === value));
    setHighlightedIndex(currentIdx);
    setOpen(true);
  };

  const selectOption = (nextStatus: string) => {
    setOpen(false);
    if (nextStatus !== value) onChange(nextStatus);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    e.stopPropagation();
    if (disabled) return;
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % options.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 + options.length) % options.length);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const picked = options[highlightedIndex];
      if (picked && !picked.isUnknown) selectOption(picked.id);
      else setOpen(false);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  const portalTarget =
    typeof document !== "undefined" ? document.querySelector<HTMLElement>(".playground-app") ?? document.body : null;

  const menu = open ? (
    <div
      ref={menuRef}
      id={listboxId}
      role="listbox"
      aria-label={ariaLabel}
      className="jantt-status-menu playground-status-menu"
      style={{
        top: coords.top !== undefined ? `${coords.top}px` : undefined,
        bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
        left: `${coords.left}px`,
        minWidth: `${coords.minWidth}px`,
        maxHeight: `${coords.maxHeight}px`
      }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={handleKeyDown}
    >
      {options.map((opt, idx) => {
        const isSelected = opt.id === value;
        const isHighlighted = idx === highlightedIndex;
        return (
          <button
            key={opt.id}
            type="button"
            role="option"
            aria-selected={isSelected}
            disabled={opt.isUnknown}
            tabIndex={-1}
            className={`jantt-status-option ${isSelected ? "is-selected" : ""} ${isHighlighted ? "is-highlighted" : ""}`}
            style={{ "--status-accent": opt.color } as React.CSSProperties}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setHighlightedIndex(idx)}
            onClick={(e) => {
              e.stopPropagation();
              if (!opt.isUnknown) selectOption(opt.id);
            }}
          >
            <span className="jantt-status-dot" aria-hidden="true" />
            <span className="jantt-status-opt-label">
              {optionPrefix}
              {opt.label}
              {opt.automatic && <span className="jantt-status-opt-auto"> (automatic)</span>}
            </span>
            {isSelected && <Check size={12} className="jantt-status-check" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`${className} jantt-status-trigger is-colored-status`}
        data-status={value}
        style={{ "--status-accent": selectedColor } as React.CSSProperties}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        title={title ?? display?.title}
        onClick={(e) => {
          e.stopPropagation();
          if (open) setOpen(false);
          else openMenu();
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <span className="jantt-status-dot" aria-hidden="true" />
        <span className="jantt-status-text">{selectedLabel}</span>
        <ChevronDown size={12} className="jantt-status-chevron" aria-hidden="true" />
      </button>
      {menu && (portalTarget ? createPortal(menu, portalTarget) : menu)}
    </>
  );
};
