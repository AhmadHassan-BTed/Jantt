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
  availableCategoryKeys?: readonly string[];
  uncategorizedCount?: number;
  onToggleCategory?: (categoryKey: string) => void;
  onClearCategories?: () => void;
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
  availableCategoryKeys,
  uncategorizedCount = 0,
  onToggleCategory,
  onClearCategories
}) => {
  if (!context.active || dismissed || context.legend.length === 0) return null;

  const meta = AUTO_COLOR_STRATEGIES.find((s) => s.id === context.config.strategy);
  const visibleEntries = context.legend.slice(0, 8);
  const hiddenCount = context.legend.length - visibleEntries.length;
  const isCategoryLens = context.config.strategy === "category" && Boolean(onToggleCategory);
  const knownCategoryKeys = availableCategoryKeys ? new Set(availableCategoryKeys) : null;
  const selectedSet = new Set(selectedCategories);
  const hasCategorySelection = isCategoryLens && selectedSet.size > 0;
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
            const isDimmed = hasCategorySelection && !isSelected;
            return (
              <button
                key={entry.id}
                type="button"
                className={`jantt-autocolor-legend-item is-clickable${isSelected ? " is-filtered" : ""}${isDimmed ? " is-filtered-out" : ""}`}
                aria-pressed={isSelected}
                onClick={() => onToggleCategory(catKey)}
                title={
                  isSelected
                    ? `${entry.label} (${entry.count}) — active category filter (click to remove)`
                    : `Filter by ${entry.label} (${entry.count})`
                }
              >
                <span className="jantt-autocolor-legend-dot" style={{ background: entry.color }} />
                <span className="jantt-autocolor-legend-label">{entry.label}</span>
                <span className="jantt-autocolor-legend-count">{entry.count}</span>
              </button>
            );
          }

          return (
            <span key={entry.id} className="jantt-autocolor-legend-item" title={`${entry.label} (${entry.count})`}>
              <span className="jantt-autocolor-legend-dot" style={{ background: entry.color }} />
              <span className="jantt-autocolor-legend-label">{entry.label}</span>
              <span className="jantt-autocolor-legend-count">{entry.count}</span>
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
