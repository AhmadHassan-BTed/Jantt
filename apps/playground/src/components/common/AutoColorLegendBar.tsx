import React from "react";
import { X, Palette } from "lucide-react";
import {
  AUTO_COLOR_STRATEGIES,
  type AutoColorPlanContext
} from "@jantt/core";

interface AutoColorLegendBarProps {
  context: AutoColorPlanContext;
  dismissed: boolean;
  onDismiss: () => void;
  onTurnOff: () => void;
}

/**
 * Interactive worksheet Auto-Color legend banner rendered below ViewToolbar when a sheet color lens is active.
 */
export const AutoColorLegendBar: React.FC<AutoColorLegendBarProps> = ({
  context,
  dismissed,
  onDismiss,
  onTurnOff
}) => {
  if (!context.active || dismissed || context.legend.length === 0) return null;

  const meta = AUTO_COLOR_STRATEGIES.find((s) => s.id === context.config.strategy);
  const visibleEntries = context.legend.slice(0, 8);
  const hiddenCount = context.legend.length - visibleEntries.length;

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
        {visibleEntries.map((entry) => (
          <span key={entry.id} className="jantt-autocolor-legend-item" title={`${entry.label} (${entry.count})`}>
            <span className="jantt-autocolor-legend-dot" style={{ background: entry.color }} />
            <span className="jantt-autocolor-legend-label">{entry.label}</span>
            <span className="jantt-autocolor-legend-count">{entry.count}</span>
          </span>
        ))}
        {hiddenCount > 0 && (
          <span className="jantt-autocolor-legend-more">+{hiddenCount} more</span>
        )}
      </div>

      <div className="jantt-autocolor-legend-actions">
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

