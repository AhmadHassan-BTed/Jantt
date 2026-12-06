import React from "react";
import { PlusCircle, Edit3, Trash2 } from "lucide-react";
import type { PlanDiff } from "../../services/ai/types";
import { useI18n } from "../../i18n/I18nProvider";
import { translateNotice } from "../../i18n/notices";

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

const DEFAULT_ORDER: PlanDiffGroup[] = ["added", "modified", "removed"];

/**
 * The task groups of a plan diff (added, changed with the fields and date changes, removed), as
 * shown in Copilot's "Plan Changes Summary". Shared by every dialog that previews plan changes.
 */
export const PlanDiffTaskList: React.FC<PlanDiffTaskListProps> = ({ diff, labels, order = DEFAULT_ORDER, emptyText }) => {
  const { t } = useI18n();
  const label = (group: PlanDiffGroup) =>
    labels?.[group] ??
    (group === "added"
      ? t("copilot.added")
      : group === "modified"
      ? t("copilot.modified")
      : t("copilot.removed"));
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
                {item.dateChanges?.map((change, changeIdx) => {
                  const text = translateNotice(change, t);
                  return (
                    <div key={`${changeIdx}-${text}`} className="diff-date-change">
                      {text}
                    </div>
                  );
                })}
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
