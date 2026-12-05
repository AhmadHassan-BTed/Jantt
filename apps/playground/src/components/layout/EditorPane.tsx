import React, { useRef, useState, useEffect } from "react";
import {
  FileJson,
  Zap,
  RotateCcw,
  Copy,
  Check,
  ChevronLeft,
  ChevronDown,
  CheckCircle2,
  AlertTriangle,
  Info,
  Upload,
  FileSpreadsheet,
  ArrowDownUp,
  AlignLeft,
  X,
  Eye,
  KeyRound,
  LogIn
} from "lucide-react";
import { shouldHideCounts, type JanttData, type ValidationResult } from "@jantt/core";
import { ConfirmDialog } from "../modals/ModalHost";

interface EditorPaneProps {
  isSidebarCollapsed: boolean;
  sidebarWidth: number;
  setIsSidebarCollapsed: (collapsed: boolean) => void;
  isLiveSyncing: boolean;
  jsonText: string;
  parsedData: JanttData | null;
  validationResult: ValidationResult;
  formatJson: () => void;
  handleResetActiveProject: () => void;
  handleCopyJson: () => void;
  copiedJson: boolean;
  handleEditorChange: (text: string) => void;
  handleImportJsonFile?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  handleDownloadJson?: () => void;
  handleExportCsv?: () => void;
  isMobile?: boolean;
  isViewer?: boolean;
  /** Whether task counts are hidden (meta.hideCounts for a viewer); defaults to deciding from `isViewer`. */
  hideCounts?: boolean;
  onPromptFork?: () => void;
  isPendingLoginEditor?: boolean;
  onOpenEditorLogin?: () => void;
}

/** Accepted by the shared importer (JSON, MS Project XML, Primavera XER, CSV). */
const IMPORT_ACCEPT = ".json,.xml,.xer,.csv,application/json,text/xml,text/csv";

/** Keys that would modify text; viewers pressing them get the "make a local copy" prompt. */
function isEditingKey(e: React.KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  return e.key.length === 1 || e.key === "Backspace" || e.key === "Delete" || e.key === "Enter";
}

export const EditorPane: React.FC<EditorPaneProps> = ({
  isSidebarCollapsed,
  sidebarWidth,
  setIsSidebarCollapsed,
  isLiveSyncing,
  jsonText,
  parsedData,
  validationResult,
  formatJson,
  handleResetActiveProject,
  handleCopyJson,
  copiedJson,
  handleEditorChange,
  handleImportJsonFile,
  handleDownloadJson,
  handleExportCsv,
  isMobile,
  isViewer = false,
  hideCounts,
  onPromptFork,
  isPendingLoginEditor = false,
  onOpenEditorLogin
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showImportExportMenu, setShowImportExportMenu] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const importExportMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showImportExportMenu) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (importExportMenuRef.current && !importExportMenuRef.current.contains(e.target as Node)) {
        setShowImportExportMenu(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowImportExportMenu(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showImportExportMenu]);

  const isCompact = isMobile || sidebarWidth < 510;
  const isNarrow = !isMobile && sidebarWidth < 310;

  return (
    <section
      id="editor-pane"
      className={`editor-pane ${isSidebarCollapsed ? "is-collapsed" : ""} ${isCompact ? "is-compact" : ""} ${isNarrow ? "is-narrow" : ""}`}
      style={{ width: isSidebarCollapsed ? "0px" : `${sidebarWidth}px` }}
      aria-label="Plan JSON editor"
      aria-hidden={isSidebarCollapsed || undefined}
      // A collapsed editor must leave the tab order and the accessibility tree entirely.
      {...({ inert: isSidebarCollapsed ? "" : undefined } as Record<string, unknown>)}
    >
      <div className="pane-header">
        <div className="pane-title" title="JSON plan: the source of truth for every view">
          <FileJson size={15} className="pane-title-icon" aria-hidden="true" />
          <span className="pane-title-text">JSON Plan</span>
          {isLiveSyncing && (
            <span className="sync-pulse-badge" title="Live synced with views">
              <Zap size={11} />
              <span className="pane-btn-label">Live Synced</span>
            </span>
          )}
        </div>

        <div className="pane-actions">
          {/* Consolidated Import / Export Dropdown with Sub-Popup */}
          <div ref={importExportMenuRef} className="editor-import-export-wrap">
            {handleImportJsonFile && (
              <input
                type="file"
                ref={fileInputRef}
                accept={IMPORT_ACCEPT}
                style={{ display: "none" }}
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                  setShowImportExportMenu(false);
                  handleImportJsonFile(e);
                  e.target.value = "";
                }}
              />
            )}
            <button
              type="button"
              className={`btn-nav pane-action-btn ${showImportExportMenu ? "is-open" : ""}`}
              onClick={() => setShowImportExportMenu((prev) => !prev)}
              title="Import or export plan data"
              aria-label="Import or export plan data"
              aria-haspopup="menu"
              aria-expanded={showImportExportMenu}
            >
              <ArrowDownUp size={13} style={{ color: "#38BDF8" }} aria-hidden="true" />
              <span className="pane-btn-label">Import / Export</span>
              <ChevronDown
                size={11}
                style={{
                  opacity: 0.7,
                  transform: showImportExportMenu ? "rotate(180deg)" : "none",
                  transition: "transform 0.15s ease"
                }}
                aria-hidden="true"
              />
            </button>

            {showImportExportMenu && (
              <div
                className="editor-import-export-popup"
                role="menu"
                aria-label="Import or export"
              >
                {/* 1. Import JSON Plan */}
                {handleImportJsonFile && (
                  <button
                    type="button"
                    className="editor-popup-item"
                    role="menuitem"
                    onClick={() => {
                      setShowImportExportMenu(false);
                      fileInputRef.current?.click();
                    }}
                  >
                    <Upload size={13} style={{ color: "#38BDF8", flexShrink: 0 }} aria-hidden="true" />
                    <span>Import plan file (.json, .xml, .xer, .csv)</span>
                  </button>
                )}

                <div className="editor-popup-divider" />

                {/* 2. Export as JSON */}
                {handleDownloadJson && (
                  <button
                    type="button"
                    className="editor-popup-item"
                    role="menuitem"
                    onClick={() => {
                      setShowImportExportMenu(false);
                      handleDownloadJson();
                    }}
                  >
                    <FileJson size={13} style={{ color: "#34D399", flexShrink: 0 }} aria-hidden="true" />
                    <span>Export as JSON (.json)</span>
                  </button>
                )}

                {/* 3. Export as CSV */}
                {handleExportCsv && (
                  <button
                    type="button"
                    className="editor-popup-item"
                    role="menuitem"
                    onClick={() => {
                      setShowImportExportMenu(false);
                      handleExportCsv();
                    }}
                  >
                    <FileSpreadsheet size={13} style={{ color: "#FBBF24", flexShrink: 0 }} aria-hidden="true" />
                    <span>Export as CSV (.csv)</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            className="btn-nav pane-action-btn"
            onClick={formatJson}
            title="Format JSON"
            aria-label="Format JSON"
            disabled={isViewer}
          >
            <AlignLeft size={13} aria-hidden="true" />
            <span className="pane-btn-label">Format</span>
          </button>
          <button
            type="button"
            className="btn-nav pane-action-btn"
            onClick={() => setConfirmReset(true)}
            title="Discard unsaved editor changes and reload the last saved version of this plan"
            aria-label="Reset editor changes"
            disabled={isViewer}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span className="pane-btn-label">Reset</span>
          </button>
          <button
            type="button"
            className="btn-nav pane-action-btn"
            onClick={handleCopyJson}
            title={copiedJson ? "Copied JSON" : "Copy JSON"}
            aria-label={copiedJson ? "Copied JSON" : "Copy JSON"}
          >
            {copiedJson ? (
              <Check size={13} style={{ color: "#10B981" }} aria-hidden="true" />
            ) : (
              <Copy size={13} aria-hidden="true" />
            )}
            <span className="pane-btn-label">{copiedJson ? "Copied" : "Copy"}</span>
          </button>
        </div>

        <button
          type="button"
          className="btn-nav pane-collapse-btn"
          onClick={() => setIsSidebarCollapsed(true)}
          title={isMobile ? "Close JSON Editor" : "Collapse JSON Sidebar"}
          aria-label={isMobile ? "Close JSON editor" : "Collapse JSON sidebar"}
          aria-controls="editor-pane"
          aria-expanded="true"
        >
          {isMobile ? (
            <>
              <X size={13} aria-hidden="true" />
              <span>Close</span>
            </>
          ) : (
            <ChevronLeft size={14} aria-hidden="true" />
          )}
        </button>
      </div>

      {isViewer && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "8px 12px",
            background: isPendingLoginEditor ? "rgba(56, 189, 248, 0.12)" : "rgba(245, 158, 11, 0.12)",
            borderBottom: isPendingLoginEditor ? "1px solid rgba(56, 189, 248, 0.3)" : "1px solid rgba(245, 158, 11, 0.3)",
            fontSize: "11.5px",
            color: isPendingLoginEditor ? "#38bdf8" : "#f59e0b",
            flexShrink: 0
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            {isPendingLoginEditor ? <KeyRound size={13} style={{ flexShrink: 0 }} /> : <Eye size={13} style={{ flexShrink: 0 }} />}
            <span>
              {isPendingLoginEditor ? (
                <><strong>Editor Invitation:</strong> Sign in with GitHub to edit & live-sync changes.</>
              ) : (
                <><strong>Read-Only Mode:</strong> Changes cannot be saved to the cloud room.</>
              )}
            </span>
          </div>
          {isPendingLoginEditor && onOpenEditorLogin ? (
            <button
              type="button"
              onClick={onOpenEditorLogin}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                padding: "2px 8px",
                fontSize: "11px",
                fontWeight: 700,
                borderRadius: "6px",
                background: "linear-gradient(135deg, #0ea5e9, #6366f1)",
                color: "#ffffff",
                border: "none",
                cursor: "pointer",
                whiteSpace: "nowrap"
              }}
              title="Log in with GitHub to activate your editor permissions and edit live"
            >
              <LogIn size={11} />
              <span>Sign in to Edit</span>
            </button>
          ) : onPromptFork ? (
            <button
              type="button"
              onClick={onPromptFork}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                padding: "2px 8px",
                fontSize: "11px",
                fontWeight: 600,
                borderRadius: "6px",
                background: "#f59e0b",
                color: "#0f172a",
                border: "none",
                cursor: "pointer",
                whiteSpace: "nowrap"
              }}
              title="Create a local copy to edit this plan without affecting the cloud room"
            >
              <Copy size={11} />
              <span>Make Local Copy</span>
            </button>
          ) : null}
        </div>
      )}

      <div className={`editor-wrapper ${isLiveSyncing ? "is-live-updating" : ""}`}>
        <textarea
          id="json-editor-textarea"
          className={`code-textarea ${isLiveSyncing ? "is-live-glowing" : ""}`}
          value={jsonText}
          readOnly={isViewer}
          aria-label="Plan JSON"
          aria-invalid={!validationResult.valid}
          aria-describedby="diagnostics-panel"
          onChange={(e) => {
            if (isViewer) return;
            handleEditorChange(e.target.value);
          }}
          // Viewers can select and copy freely; only an actual edit attempt asks to make a copy.
          onKeyDown={(e) => {
            if (isViewer && isEditingKey(e)) {
              e.preventDefault();
              onPromptFork?.();
            }
          }}
          onPaste={(e) => {
            if (isViewer) {
              e.preventDefault();
              onPromptFork?.();
            }
          }}
          onCut={(e) => {
            if (isViewer) {
              e.preventDefault();
              onPromptFork?.();
            }
          }}
          onDrop={(e) => {
            if (isViewer) {
              e.preventDefault();
              onPromptFork?.();
            }
          }}
          spellCheck={false}
          placeholder="Paste or write your Jantt JSON plan here..."
        />
      </div>

      {/* Real-time Diagnostics Bar */}
      <div className="diagnostics-panel" id="diagnostics-panel" aria-live="polite">
        <div className="diagnostics-title">
          {validationResult.valid ? (
            <>
              <CheckCircle2 size={16} className="diag-valid" />
              <span className="diag-valid">
                {/* A plan with meta.hideCounts shows view-only viewers no task count. */}
                {(hideCounts ?? shouldHideCounts(parsedData?.meta, isViewer))
                  ? "Valid Jantt Plan"
                  : `Valid Jantt Plan (${parsedData?.tasks?.length || 0} tasks)`}
              </span>
            </>
          ) : (
            <>
              <AlertTriangle size={16} className="diag-invalid" />
              <span className="diag-invalid">{validationResult.errors.length} Schema Issue(s) Found</span>
            </>
          )}
        </div>

        {!validationResult.valid && (
          <div className="error-list">
            {validationResult.errors.map((err, idx) => (
              <div key={idx} className="error-card">
                <div className="error-msg">
                  <strong>{err.path}:</strong> {err.message}
                </div>
                {err.suggestion && (
                  <div className="error-suggestion" style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    <Info size={14} style={{ flexShrink: 0 }} />
                    <span>{err.suggestion}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {confirmReset && (
        <ConfirmDialog
          title="Reset to the last saved version?"
          tone="danger"
          confirmLabel="Discard unsaved edits"
          message="The editor reloads the last saved version of this plan. Edits that have not been saved yet are lost."
          onConfirm={() => {
            setConfirmReset(false);
            handleResetActiveProject();
          }}
          onCancel={() => setConfirmReset(false)}
        />
      )}
    </section>
  );
};
