import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ListChecks, Plus, Trash2, X } from "lucide-react";
import {
  BUILTIN_STATUS_CATEGORY,
  DEFAULT_BASE_FOR_CATEGORY,
  DEFAULT_CUSTOM_STATUS_COLOR,
  MAX_CUSTOM_STATUSES,
  MAX_STATUS_LABEL_LENGTH,
  STATUS_CATEGORIES,
  WORKFLOW_STATUS_OPTIONS,
  getStatusRegistry,
  makeStatusId,
  normalizePlanStatuses,
  rowsUsingStatus,
  statusesReferencing,
  type CustomStatusDef,
  type JanttData,
  type StatusCategory,
  type WorkflowStatus
} from "@jantt/core";
import { Modal, ModalHeader } from "./ModalHost";
import { withPlanStatuses } from "../../board-statuses";

export const STATUS_CATEGORY_LABELS: Readonly<Record<StatusCategory, string>> = {
  todo: "To do",
  active: "Active",
  waiting: "Waiting",
  done: "Done",
  closed: "Closed"
};

/** `<input type="color">` only takes #rrggbb. */
function toColorInputValue(color: string): string {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : DEFAULT_CUSTOM_STATUS_COLOR.toLowerCase();
}

function builtinLabel(id: string): string {
  return WORKFLOW_STATUS_OPTIONS.find((o) => o.id === id)?.label ?? id;
}

export interface BoardStatusesEditorProps {
  plan: JanttData;
  /** Writes the plan with its new `meta.statuses` (the guarded plan commit every plan edit uses). */
  onCommit: (next: JanttData) => void;
}

/**
 * Editor of a board's own statuses (`plan.meta.statuses`): add (label, color, category, base,
 * optional "automatic until ready" with a ready status and gate rows), rename, recolor, reorder and
 * remove. A status still set on a row, or the ready status of another status, cannot be removed:
 * the editor names who uses it. Every change is one plan commit, so undo and room sync apply.
 */
export const BoardStatusesEditor: React.FC<BoardStatusesEditorProps> = ({ plan, onCommit }) => {
  const defs = useMemo(() => normalizePlanStatuses(plan.meta?.statuses), [plan.meta?.statuses]);
  const liveTasks = useMemo(() => (plan.tasks || []).filter((t) => !t._deleted), [plan.tasks]);
  const taskName = (id: string) => {
    const t = liveTasks.find((task) => task.id === id);
    return (t && (t.label || t.name)) || id;
  };
  const [blocked, setBlocked] = useState<{ id: string; message: string } | null>(null);

  const [label, setLabel] = useState("");
  const [color, setColor] = useState(DEFAULT_CUSTOM_STATUS_COLOR.toLowerCase());
  const [category, setCategory] = useState<StatusCategory>("active");
  const [base, setBase] = useState<string>("");
  const [automatic, setAutomatic] = useState(false);
  const [readyStatus, setReadyStatus] = useState<string>("in-progress");
  const [gates, setGates] = useState<string[]>([]);
  const [error, setError] = useState("");

  const commit = (next: CustomStatusDef[]) => {
    setBlocked(null);
    onCommit(withPlanStatuses(plan, next));
  };

  const update = (id: string, patch: Partial<CustomStatusDef>) =>
    commit(defs.map((d) => (d.id === id ? { ...d, ...patch } : d)));

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= defs.length) return;
    const next = [...defs];
    [next[index], next[target]] = [next[target], next[index]];
    commit(next);
  };

  const remove = (def: CustomStatusDef) => {
    const rows = rowsUsingStatus(plan.tasks || [], def.id);
    const refs = statusesReferencing(defs, def.id);
    if (rows.length > 0 || refs.length > 0) {
      const parts: string[] = [];
      if (rows.length > 0) {
        const names = rows.slice(0, 5).map(taskName);
        parts.push(`used by ${rows.length === 1 ? "row" : `${rows.length} rows`}: ${names.join(", ")}${rows.length > 5 ? ` +${rows.length - 5}` : ""}`);
      }
      if (refs.length > 0) {
        const names = refs.map((id) => defs.find((d) => d.id === id)?.label ?? id);
        parts.push(`the ready status of ${names.join(", ")}`);
      }
      setBlocked({ id: def.id, message: `"${def.label}" cannot be removed: it is ${parts.join("; and ")}. Change those first.` });
      return;
    }
    commit(defs.filter((d) => d.id !== def.id));
  };

  const basesForCategory = WORKFLOW_STATUS_OPTIONS.filter((o) => BUILTIN_STATUS_CATEGORY[o.id as WorkflowStatus] === category);
  const readyChoices = readyStatusChoices(defs);
  const full = defs.length >= MAX_CUSTOM_STATUSES;

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = label.trim();
    if (!trimmed) {
      setError("Give the status a name.");
      return;
    }
    if (full) {
      setError(`A board keeps at most ${MAX_CUSTOM_STATUSES} statuses.`);
      return;
    }
    const def: CustomStatusDef = {
      id: makeStatusId(trimmed, defs.map((d) => d.id)),
      label: trimmed.slice(0, MAX_STATUS_LABEL_LENGTH),
      color,
      category
    };
    if (base) def.base = base as WorkflowStatus;
    if (automatic) {
      const cleanGates = [...new Set(gates.filter(Boolean))];
      if (!readyChoices.some((c) => c.id === readyStatus)) {
        setError("Pick the status the row shows once it is ready.");
        return;
      }
      def.auto = { readyStatus, ...(cleanGates.length > 0 ? { gates: cleanGates } : {}) };
    }
    commit([...defs, def]);
    setLabel("");
    setBase("");
    setAutomatic(false);
    setGates([]);
    setError("");
  };

  const registry = getStatusRegistry(plan);
  const describeAuto = (def: CustomStatusDef) => {
    if (!def.auto) return null;
    const ready = registry.get(def.auto.readyStatus)?.label ?? def.auto.readyStatus;
    const gateText = def.auto.gates?.length ? def.auto.gates.map(taskName).join(", ") : "the row's predecessors";
    return `Automatic: shows "${ready}" once ${gateText} ${def.auto.gates && def.auto.gates.length === 1 ? "is" : "are"} done`;
  };

  return (
    <div className="board-statuses-editor">
      {defs.length === 0 ? (
        <p className="board-statuses-empty">This board has only the built-in statuses. Add your own below.</p>
      ) : (
        <ol className="board-statuses-list" aria-label="Board statuses">
          {defs.map((def, index) => {
            const autoText = describeAuto(def);
            return (
              <li key={def.id} className="board-statuses-row" data-status-id={def.id}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                  <input
                    type="color"
                    aria-label={`Color of ${def.label}`}
                    value={toColorInputValue(def.color)}
                    onChange={(e) => update(def.id, { color: e.target.value })}
                  />
                  <input
                    key={`${def.id}:${def.label}`}
                    type="text"
                    aria-label={`Name of ${def.label}`}
                    defaultValue={def.label}
                    maxLength={MAX_STATUS_LABEL_LENGTH}
                    onBlur={(e) => {
                      const next = e.target.value.trim();
                      if (next && next !== def.label) update(def.id, { label: next });
                      else e.target.value = def.label;
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        e.currentTarget.blur();
                      }
                    }}
                  />
                  <span className="board-statuses-meta">
                    {STATUS_CATEGORY_LABELS[def.category]} · means {builtinLabel(def.base ?? DEFAULT_BASE_FOR_CATEGORY[def.category])}
                  </span>
                  <button type="button" className="btn-nav" aria-label={`Move ${def.label} up`} disabled={index === 0} onClick={() => move(index, -1)}>
                    <ArrowUp size={12} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn-nav"
                    aria-label={`Move ${def.label} down`}
                    disabled={index === defs.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown size={12} aria-hidden="true" />
                  </button>
                  <button type="button" className="btn-nav" aria-label={`Remove ${def.label}`} onClick={() => remove(def)}>
                    <Trash2 size={12} aria-hidden="true" />
                  </button>
                </div>
                {autoText && <div className="board-statuses-meta">{autoText}</div>}
                {blocked?.id === def.id && (
                  <p role="alert" className="board-statuses-blocked">
                    {blocked.message}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}

      <form className="task-action-form board-statuses-add" onSubmit={add} aria-label="Add a status">
        <label>
          Name
          <input type="text" value={label} maxLength={MAX_STATUS_LABEL_LENGTH} placeholder="e.g. Waiting on IELTS" onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label>
          Color
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
        </label>
        <label>
          Category
          <select
            value={category}
            onChange={(e) => {
              setCategory(e.target.value as StatusCategory);
              setBase("");
            }}
          >
            {STATUS_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {STATUS_CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Means (for progress, filters and checks)
          <select value={base} onChange={(e) => setBase(e.target.value)}>
            <option value="">Default ({builtinLabel(DEFAULT_BASE_FOR_CATEGORY[category])})</option>
            {basesForCategory.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <input type="checkbox" checked={automatic} onChange={(e) => setAutomatic(e.target.checked)} />
          Automatic until ready
        </label>
        {automatic && (
          <fieldset className="board-statuses-auto">
            <legend>Until ready</legend>
            <label>
              Then show
              <select value={readyStatus} onChange={(e) => setReadyStatus(e.target.value)}>
                {readyChoices.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="board-statuses-meta">
              {gates.length === 0 ? "Waits on the row's own predecessors. Or pick the rows it waits on:" : "Waits on these rows:"}
            </p>
            {gates.map((gate, i) => (
              <div key={i} style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                <select
                  aria-label={`Gate row ${i + 1}`}
                  value={gate}
                  onChange={(e) => setGates(gates.map((g, j) => (j === i ? e.target.value : g)))}
                >
                  <option value="">Choose a row</option>
                  {liveTasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label || t.name || t.id}
                    </option>
                  ))}
                </select>
                <button type="button" className="btn-nav" aria-label={`Remove gate row ${i + 1}`} onClick={() => setGates(gates.filter((_, j) => j !== i))}>
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            ))}
            <button type="button" className="btn-nav" onClick={() => setGates([...gates, ""])} disabled={liveTasks.length === 0}>
              Add gate row
            </button>
          </fieldset>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="btn-nav is-primary" type="submit" disabled={full}>
          <Plus size={12} aria-hidden="true" /> Add status
        </button>
      </form>
    </div>
  );
};

export interface BoardStatusesModalProps extends BoardStatusesEditorProps {
  onClose: () => void;
}


/** Categories a ready status may have: an open state, never a finished (done) or closed one. */
const READY_CATEGORIES: ReadonlySet<StatusCategory> = new Set<StatusCategory>(["todo", "active", "waiting"]);

/**
 * The statuses an automatic status may show once ready: an open status (todo, active or waiting)
 * that is not automatic itself, built-in or the board's own. A done or closed ready status would
 * show a row as finished while every engine still reads it as open.
 */
export function readyStatusChoices(defs: ReadonlyArray<CustomStatusDef>): Array<{ id: string; label: string }> {
  return [
    ...WORKFLOW_STATUS_OPTIONS.filter((o) => READY_CATEGORIES.has(BUILTIN_STATUS_CATEGORY[o.id as WorkflowStatus])).map((o) => ({ id: o.id, label: o.label })),
    ...defs.filter((d) => !d.auto && READY_CATEGORIES.has(d.category)).map((d) => ({ id: d.id, label: d.label }))
  ];
}

export const BoardStatusesModal: React.FC<BoardStatusesModalProps> = ({ plan, onCommit, onClose }) => (
  <Modal onClose={onClose} maxWidth={560} ariaLabel="Board statuses">
    <ModalHeader icon={<ListChecks size={18} />} title="Board statuses" subtitle="Statuses of this board, shown after the built-in ones." />
    <div style={{ padding: "0 18px 18px", overflowY: "auto" }}>
      <BoardStatusesEditor plan={plan} onCommit={onCommit} />
    </div>
  </Modal>
);
