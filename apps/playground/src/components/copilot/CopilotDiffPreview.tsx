import React from "react";
import { Check, X, RotateCcw } from "lucide-react";
import type { PlanDiff } from "../../services/ai/types";
import { PlanDiffTaskList } from "../common/PlanDiffTaskList";

interface CopilotDiffPreviewProps {
  diff: PlanDiff;
  blockedReason?: string;
  onAccept?: () => void;
  onReject?: () => void;
  onRevert?: () => void;
  applied?: boolean;
}

export const CopilotDiffPreview: React.FC<CopilotDiffPreviewProps> = ({
  diff,
  onAccept,
  blockedReason,
  onReject,
  onRevert,
  applied
}) => {
  return (
    <div className="copilot-diff-card">
      <div className="copilot-diff-header">
        <span className="copilot-diff-title">Plan Changes Summary</span>
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          {applied === true && (
            <span className="copilot-diff-badge is-applied">
              <Check size={10} />
              <span>Applied to Plan</span>
            </span>
          )}
          {applied === true && onRevert && (
            <button type="button" className="copilot-btn-revert" onClick={onRevert} title="Revert to previous plan state">
              <RotateCcw size={11} />
              <span>Revert</span>
            </button>
          )}
          {applied === false && (
            <span className="copilot-diff-badge is-rejected">
              <X size={10} />
              <span>Dismissed</span>
            </span>
          )}
        </div>
      </div>

      <p className="copilot-diff-summary-text">{diff.summary}</p>

      <PlanDiffTaskList diff={diff} />

      {applied === undefined && onAccept && blockedReason && <p role="status">{blockedReason}</p>}
      {applied === undefined && onAccept && onReject && (
        <div className="copilot-diff-actions">
          <button type="button" className="copilot-btn-accept" disabled={Boolean(blockedReason)} onClick={onAccept}>
            <Check size={13} />
            <span>Apply Changes</span>
          </button>
          <button type="button" className="copilot-btn-reject" onClick={onReject}>
            <X size={13} />
            <span>Discard</span>
          </button>
        </div>
      )}
    </div>
  );
};
