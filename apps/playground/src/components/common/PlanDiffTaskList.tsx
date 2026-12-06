import React from "react";
import { PlusCircle, Edit3, Trash2 } from "lucide-react";
import type { PlanDiff } from "../../services/ai/types";

export type PlanDiffGroup = "added" | "modified" | "removed";

export interface PlanDiffTaskListProps {
  diff: Pick<PlanDiff, "tasksAdded" | "tasksModified" | "tasksRemoved">;
  /** Group headings; the count is appended. Defaults: "Added", "Modified", "Removed". */
  labels?: Partial<Record<PlanDiffGroup, string>>;
  /** Group order. Default: added, modified, removed. */
  order?: PlanDiffGroup[];
  /** Shown when no task differs. Nothing is rendered without it. */
  emptyText?: string;
}

const DEFAULT_LABELS: Record<PlanDiffGroup, string> = { added: "Added", modified: "Modified", removed: "Removed" };
const DEFAULT_ORDER: PlanDiffGroup[] = ["added", "modified", "removed"];

/**
 * The task groups of a plan diff (added, changed with the fields and date changes, removed), as
 * shown in Copilot's "Plan Changes Summary". Shared by every dialog that previews plan changes.
 */
export const PlanDiffTaskList: React.FC<PlanDiffTaskListProps> = ({ diff, labels, order = DEFAULT_ORDER, emptyText }) => {
  const label = (group: PlanDiffGroup) => labels?.[group] ?? DEFAULT_LABELS[group];
  const isEmpty = diff.tasksAdded.length === 0 && diff.tasksModified.length === 0 && diff.tasksRemoved.length === 0;

  const renderGroup = (group: PlanDiffGroup) => {
    if (group === "added" && diff.tasksAdded.length > 0) {
      return (
        <div key={group} className="copilot-diff-group is-add">
          <div className="copilot-diff-group-label">
            <PlusCircle size={12} aria-hidden="true" />
            <span>
              {label(group)} ({diff.tasksAdded.length})
            </span>
          </div>
          <ul className="copilot-diff-list">
            {diff.tasksAdded.map((name, idx) => (
              <li key={idx} className="copilot-diff-item">
                + {name}
              </li>
            ))}
          </ul>
        </div>
      );
    }
    if (group === "modified" && diff.tasksModified.length > 0) {
      return (
        <div key={group} className="copilot-diff-group is-mod">
          <div className="copilot-diff-group-label">
            <Edit3 size={12} aria-hidden="true" />
            <span>
              {label(group)} ({diff.tasksModified.length})
            </span>
          </div>
          <ul className="copilot-diff-list">
            {diff.tasksModified.map((item, idx) => (
              <li key={idx} className="copilot-diff-item">
                ~ {item.label} <span className="copilot-diff-fields">({item.changedFields.join(", ")})</span>
                {item.dateChanges?.map((change) => (
                  <div key={change} className="diff-date-change">
                    {change}
                  </div>
                ))}
              </li>
            ))}
          </ul>
        </div>
      );
    }
    if (group === "removed" && diff.tasksRemoved.length > 0) {
      return (
        <div key={group} className="copilot-diff-group is-del">
          <div className="copilot-diff-group-label">
            <Trash2 size={12} aria-hidden="true" />
            <span>
              {label(group)} ({diff.tasksRemoved.length})
            </span>
          </div>
          <ul className="copilot-diff-list">
            {diff.tasksRemoved.map((name, idx) => (
              <li key={idx} className="copilot-diff-item">
                - {name}
              </li>
            ))}
          </ul>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="copilot-diff-details">
      {isEmpty && emptyText ? <p className="copilot-diff-summary-text">{emptyText}</p> : order.map(renderGroup)}
    </div>
  );
};
