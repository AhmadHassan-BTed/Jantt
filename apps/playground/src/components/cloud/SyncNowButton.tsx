import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, CloudDownload, RefreshCw } from "lucide-react";
import type { CloudCheckState } from "../../hooks/useRoomSync";

export interface SyncNowButtonProps {
  check: CloudCheckState;
  onSync: () => void;
  className?: string;
  style?: React.CSSProperties;
  /** How long a result replaces the "Sync" label (ms). */
  resultMs?: number;
}

const RESULT_ICON: Record<string, React.ReactNode> = {
  "up-to-date": <CheckCircle2 size={12} aria-hidden="true" style={{ color: "#22C55E" }} />,
  "cloud-newer": <CloudDownload size={12} aria-hidden="true" style={{ color: "var(--jantt-accent, #38BDF8)" }} />,
  "local-changes": <AlertTriangle size={12} aria-hidden="true" style={{ color: "#F59E0B" }} />,
  unavailable: <AlertTriangle size={12} aria-hidden="true" style={{ color: "#F59E0B" }} />
};

/**
 * "Sync" for the open cloud room: compares this device's copy with the cloud copy now and shows
 * the outcome (Up to date / Cloud is newer (updated) / You have changes not in the cloud) on the
 * button for a few seconds.
 */
export const SyncNowButton: React.FC<SyncNowButtonProps> = ({ check, onSync, className, style, resultMs = 6000 }) => {
  const [, setTick] = useState(0);
  const checking = check.result === "checking";
  const showResult = !checking && check.result !== null && Date.now() - check.at < resultMs;

  useEffect(() => {
    if (!showResult) return;
    const timer = window.setTimeout(() => setTick((n) => n + 1), Math.max(0, check.at + resultMs - Date.now()));
    return () => window.clearTimeout(timer);
  }, [showResult, check.at, resultMs]);

  const label = checking ? "Checking…" : showResult ? check.message : "Sync";
  const icon = checking ? (
    <RefreshCw size={12} className="spin-sync-icon" aria-hidden="true" />
  ) : showResult && check.result ? (
    RESULT_ICON[check.result]
  ) : (
    <RefreshCw size={12} aria-hidden="true" />
  );

  return (
    <button
      type="button"
      className={className}
      style={style}
      onClick={onSync}
      disabled={checking}
      aria-busy={checking}
      data-sync-result={showResult ? check.result ?? undefined : undefined}
      title={
        check.result && !checking && check.message
          ? `Last check: ${check.message}. Click to compare with the cloud copy again.`
          : "Compare this device's copy with the cloud copy now"
      }
    >
      {icon}
      <span className="nav-label" aria-live="polite">
        {label}
      </span>
    </button>
  );
};
