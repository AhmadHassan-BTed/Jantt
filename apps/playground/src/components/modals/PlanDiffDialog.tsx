import React, { useId, useRef } from "react";
import { AlertTriangle, GitCompare } from "lucide-react";
import { Modal, ModalHeader } from "./ModalHost";
import { PlanDiffTaskList, type PlanDiffGroup } from "../common/PlanDiffTaskList";
import type { PlanDiff } from "../../services/ai/types";
import { useI18n } from "../../i18n/I18nProvider";
import { translateNotice } from "../../i18n/notices";

export interface PlanDiffDialogAction {
  /** Stable id, used for focus and tests. */
  id: string;
  label: string;
  /** One plain sentence under the button: what happens when it is chosen. */
  description?: string;
  tone?: "primary" | "danger" | "default";
  onSelect: () => void;
}

export interface PlanDiffDialogProps {
  title: string;
  /** Plain explanation shown above the list. */
  intro: React.ReactNode;
  /** Heading of the list card. */
  listTitle?: string;
  diff: Pick<PlanDiff, "tasksAdded" | "tasksModified" | "tasksRemoved" | "summary">;
  labels?: Partial<Record<PlanDiffGroup, string>>;
  order?: PlanDiffGroup[];
  emptyText?: string;
  actions: PlanDiffDialogAction[];
  /** Escape, backdrop and the close button. */
  onClose: () => void;
  /** The action focused when the dialog opens (default: the first). */
  initialActionId?: string;
  tone?: "accent" | "danger";
}

const DANGER_STYLE: React.CSSProperties = { background: "#DC2626", borderColor: "#DC2626", color: "#FFFFFF" };

/**
 * A dialog that previews plan changes with the same task list as Copilot's "Plan Changes
 * Summary" card (added, changed with fields and date changes, removed) and asks for a choice.
 */
export const PlanDiffDialog: React.FC<PlanDiffDialogProps> = ({
  title,
  intro,
  listTitle = "Tasks that differ",
  diff,
  labels,
  order,
  emptyText = "No tasks differ.",
  actions,
  onClose,
  initialActionId,
  tone = "accent"
}) => {
  const { t } = useI18n();
  const introId = useId();
  const initialRef = useRef<HTMLButtonElement>(null);
  const focusId = initialActionId ?? actions[0]?.id;
  const summaryText = Array.isArray(diff.summary)
    ? diff.summary.map((item) => translateNotice(item, t)).join(" • ")
    : translateNotice(diff.summary, t);

  return (
    <Modal onClose={onClose} maxWidth={560} role="alertdialog" ariaDescribedBy={introId} initialFocusRef={initialRef}>
      <ModalHeader
        icon={tone === "danger" ? <AlertTriangle size={18} /> : <GitCompare size={18} />}
        tone={tone === "danger" ? "danger" : "accent"}
        title={title}
      />
      <div
        className="prompt-modal-body"
        style={{ fontSize: "13px", lineHeight: 1.5, color: "var(--jantt-text)", overflowY: "auto", minHeight: 0 }}
      >
        <div id={introId}>{intro}</div>
        <section className="copilot-diff-card" aria-label={listTitle} style={{ marginTop: 0 }}>
          <div className="copilot-diff-header">
            <span className="copilot-diff-title">{listTitle}</span>
          </div>
          <p className="copilot-diff-summary-text">{summaryText}</p>
          <PlanDiffTaskList diff={diff} labels={labels} order={order} emptyText={emptyText} />
        </section>
      </div>
      <div
        className="prompt-modal-footer"
        style={{ flexDirection: "column", alignItems: "stretch", gap: "8px", flexShrink: 0 }}
      >
        {actions.map((action) => (
          <div key={action.id} style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
            <button
              ref={action.id === focusId ? initialRef : undefined}
              type="button"
              data-action={action.id}
              className={`btn-nav${action.tone === "primary" || action.tone === "danger" ? " btn-nav-primary" : ""}`}
              style={{ justifyContent: "center", ...(action.tone === "danger" ? DANGER_STYLE : null) }}
              onClick={action.onSelect}
            >
              {action.label}
            </button>
            {action.description && (
              <span style={{ fontSize: "11.5px", color: "var(--jantt-text-muted)", textAlign: "center" }}>
                {action.description}
              </span>
            )}
          </div>
        ))}
      </div>
    </Modal>
  );
};
