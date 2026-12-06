import React from "react";
import { X, Palette } from "lucide-react";
import {
  AUTO_COLOR_STRATEGIES,
  UNCATEGORIZED_CATEGORY_KEY,
  type AutoColorPlanContext
} from "@jantt/core";

interface AutoColorLegendBarProps {
  context: AutoColorPlanContext;
  dismissed: boolean;
  onDismiss: () => void;
  onTurnOff: () => void;
  selectedCategories?: readonly string[];
  excludedCategories?: readonly string[];
  availableCategoryKeys?: readonly string[];
  uncategorizedCount?: number;
  onToggleCategory?: (categoryKey: string) => void;
  onToggleExcludedCategory?: (categoryKey: string) => void;
  onClearCategories?: () => void;
  onClearExcludedCategories?: () => void;
  /** Leaves out the per-entry task counts for a view-only viewer of a plan with meta.hideCounts. */
  hideCounts?: boolean;
}

/**
 * Interactive worksheet Auto-Color legend banner rendered below ViewToolbar when a sheet color lens is active.
 * In Category mode, clicking any category pill toggles it directly in the worksheet category filter.
 */
export const AutoColorLegendBar: React.FC<AutoColorLegendBarProps> = ({
  context,
  dismissed,
  onDismiss,
  onTurnOff,
  selectedCategories = [],
  excludedCategories = [],
  availableCategoryKeys,
  uncategorizedCount = 0,
  onToggleCategory,
  onToggleExcludedCategory,
  onClearCategories,
  onClearExcludedCategories,
  hideCounts = false
}) => {
  if (!context.active || dismissed || context.legend.length === 0) return null;

  const meta = AUTO_COLOR_STRATEGIES.find((s) => s.id === context.config.strategy);
  const visibleEntries = context.legend.slice(0, 8);
  const hiddenCount = context.legend.length - visibleEntries.length;
  const isCategoryLens = context.config.strategy === "category" && Boolean(onToggleCategory);
  const knownCategoryKeys = availableCategoryKeys ? new Set(availableCategoryKeys) : null;
  const selectedSet = new Set(selectedCategories);
  const excludedSet = new Set(excludedCategories);
  const hasCategorySelection = isCategoryLens && selectedSet.size > 0;
  const hasExcludedCategories = isCategoryLens && excludedSet.size > 0;
  const resolveCategoryKey = (entryId: string): string | null => {
    if (!isCategoryLens || !entryId.startsWith("cat:")) return null;
    const rawKey = entryId.slice(4);
    if (
      rawKey === "general" &&
      knownCategoryKeys &&
      !knownCategoryKeys.has("general") &&
      uncategorizedCount > 0
    ) {
      return UNCATEGORIZED_CATEGORY_KEY;
    }
    return rawKey;
  };
  const withCount = (label: string, count: number) => (hideCounts ? label : `${label} (${count})`);

  return (
    <div
      className="jantt-autocolor-legend"
      role="region"
      aria-label="Active sheet color key"
      data-autocolor-strategy={context.config.strategy}
    >
      <div className="jantt-autocolor-legend-title">
        <Palette size={12} aria-hidden="true" />
        <span>{meta?.shortLabel || context.config.strategy}:</span>
      </div>

      <div className="jantt-autocolor-legend-items">
        {visibleEntries.map((entry) => {
          const catKey = resolveCategoryKey(entry.id);
          if (catKey && onToggleCategory) {
            const isSelected = selectedSet.has(catKey);
            const isExcluded = excludedSet.has(catKey);
            const isDimmed = !isExcluded && hasCategorySelection && !isSelected;
            return (
              <button
                key={entry.id}
                type="button"
                className={`jantt-autocolor-legend-item is-clickable${isSelected ? " is-filtered" : ""}${isExcluded ? " is-excluded" : ""}${isDimmed ? " is-filtered-out" : ""}`}
                aria-pressed={isSelected || isExcluded}
                aria-label={
                  isExcluded
                    ? `Stop excluding ${entry.label}`
                    : isSelected
                    ? `Remove ${entry.label} filter`
                    : `Filter by ${entry.label}`
                }
                onClick={() => {
                  if (isExcluded && onToggleExcludedCategory) {
                    onToggleExcludedCategory(catKey);
                  } else {
                    onToggleCategory(catKey);
                  }
                }}
                title={
                  isExcluded
                    ? `${withCount(entry.label, entry.count)} — excluded (click to stop excluding)`
                    : isSelected
                    ? `${withCount(entry.label, entry.count)} — active category filter (click to remove)`
                    : `Filter by ${withCount(entry.label, entry.count)}`
                }
              >
                <span className="jantt-autocolor-legend-dot" style={{ background: entry.color }} />
                <span className="jantt-autocolor-legend-label">{entry.label}</span>
                {!hideCounts && <span className="jantt-autocolor-legend-count">{entry.count}</span>}
              </button>
            );
          }

          return (
            <span key={entry.id} className="jantt-autocolor-legend-item" title={withCount(entry.label, entry.count)}>
              <span className="jantt-autocolor-legend-dot" style={{ background: entry.color }} />
              <span className="jantt-autocolor-legend-label">{entry.label}</span>
              {!hideCounts && <span className="jantt-autocolor-legend-count">{entry.count}</span>}
            </span>
          );
        })}
        {hiddenCount > 0 && (
          <span className="jantt-autocolor-legend-more">+{hiddenCount} more</span>
        )}
      </div>

      <div className="jantt-autocolor-legend-actions">
        {hasCategorySelection && onClearCategories && (
          <button
            type="button"
            className="jantt-autocolor-legend-clear"
            onClick={onClearCategories}
            title="Show all categories"
          >
            Show all
          </button>
        )}
        {hasExcludedCategories && onClearExcludedCategories && (
          <button
            type="button"
            className="jantt-autocolor-legend-clear"
            onClick={onClearExcludedCategories}
            title="Restore excluded categories"
          >
            Clear excluded
          </button>
        )}
        <button
          type="button"
          className="jantt-autocolor-legend-off"
          onClick={onTurnOff}
          title="Switch back to saved custom/category colors (preserves all custom colors)"
        >
          Turn off
        </button>
        <button
          type="button"
          className="jantt-autocolor-legend-dismiss"
          onClick={onDismiss}
          aria-label="Hide color key"
          title="Hide color key"
        >
          <X size={12} />
        </button>
      </div>
    </div>
  );
};
