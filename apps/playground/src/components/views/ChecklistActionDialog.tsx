import { useI18n } from "../../i18n/I18nProvider";
import React, { useMemo, useState } from "react";
import {
  addDays,
  collectPlanAssignees,
  collectPlanCategories,
  ensureCategoryInMap,
  getDatePart,
  getTimePart,
  isValidISODate,
  pickCategoryColor,
  resolveCategoryChoice,
  resolveSchedule,
  sanitizeCssColor,
  toEpochMinutes,
  type JanttData,
  type Task
} from "@jantt/core";
import type { EffectivePerson } from "../../types";
import { isAutoCascadeEnabled } from "../../utils";
import { triggerHaptic } from "../../services/platform";
import { Modal, ModalHeader } from "../modals/ModalHost";
import { OptionCombobox, type OptionComboboxItem } from "../common/OptionCombobox";
import { StatusSelect } from "../common/StatusSelect";
import { TaskColorPicker } from "../common/TaskColorPicker";
import { applyTaskStatus, getStatusValue } from "./KanbanView";
import { useBoardStatuses } from "../../board-statuses";

export const checklistActions = {
  status: "Set status",
  category: "Change category",
  color: "Set color",
  shift: "Shift dates",
  assignee: "Assign member",
  delete: "Delete"
} as const;

export type ChecklistAction = keyof typeof checklistActions | "dates";

/** Message keys for the action titles; `checklistActions` stays untouched for existing consumers. */
export const CHECKLIST_ACTION_KEYS = {
  status: "check.action.status",
  color: "check.action.color",
  category: "check.action.category",
  shift: "check.action.shift",
  assignee: "check.action.assignee",
  delete: "check.action.delete"
} as const;
export interface TaskSelection {
  action: ChecklistAction;
  ids: Set<string>;
}

interface Props {
  selection: TaskSelection;
  plan: JanttData;
  people: EffectivePerson[];
  onCommit: (plan: JanttData) => void;
  onDelete: (ids: Set<string>) => void;
  onClose: () => void;
}

export function ChecklistActionDialog({ selection, plan, people, onCommit, onDelete, onClose }: Props) {
  const { t } = useI18n();
  const { action, ids } = selection;
  const tasks = plan.tasks.filter(task => !task._deleted && ids.has(task.id));
  const { registry: statusRegistry } = useBoardStatuses(plan);
  const statusOptions = useMemo(
    () =>
      statusRegistry.custom.length > 0
        ? statusRegistry.options.map((o) => ({ id: o.id, label: o.label, color: o.color, automatic: Boolean(o.auto) }))
        : undefined,
    [statusRegistry]
  );
  const first = tasks[0];
  const single = tasks.length === 1;
  const title = action === "dates" ? t("check.action.dates") : t(CHECKLIST_ACTION_KEYS[action]);
  const categoryItems = useMemo<OptionComboboxItem[]>(
    () =>
      collectPlanCategories(plan.categories, plan.tasks).map((c) => ({
        value: c.key,
        label: c.label,
        color: c.color
      })),
    [plan.categories, plan.tasks]
  );
  const assigneeItems = useMemo<OptionComboboxItem[]>(
    () =>
      collectPlanAssignees(plan.tasks, people, plan.teams).map((a) => ({
        value: a.value,
        label: a.label,
        color: a.color,
        subtitle: a.subtitle,
        searchTerms: a.username ? [a.username, a.username.replace(/^@+/, "")] : undefined
      })),
    [plan.tasks, people, plan.teams]
  );
  const [original] = useState(first);
  const [value, setValue] = useState(() => {
    if (action === "shift") return "1";
    if (action === "category") return first?.category || categoryItems[0]?.value || "";
    if (action === "color") return single ? sanitizeCssColor(first?.color) || "" : "";
    if (action === "status") return first ? getStatusValue(first, statusRegistry) : "not-started";
    if (action === "assignee" && single) return people.find(person => person.id === first.assignee || person.name === first.assignee)?.id || first.assignee || "";
    return "";
  });
  const [startDate, setStartDate] = useState(() => (first?.start && isValidISODate(first.start) ? getDatePart(first.start) : first?.start || ""));
  const [startTime, setStartTime] = useState(() => (first?.start ? getTimePart(first.start) : ""));
  const [endDate, setEndDate] = useState(() => (first?.end && isValidISODate(first.end) ? getDatePart(first.end) : first?.end || ""));
  const [endTime, setEndTime] = useState(() => (first?.end ? getTimePart(first.end) : ""));
  const [error, setError] = useState("");
  const affectsDates = action === "shift" || action === "dates";
  const locked = affectsDates && tasks.some(task => task.locked);
  const combine = (d: string, t: string) => (d && t ? `${d}T${t}` : d);
  const apply = (event: React.FormEvent) => {
    event.preventDefault();
    if (!first || locked) return;
    if (action === "delete") { onDelete(ids); onClose(); return; }
    let next: Task[];
    let nextCategories = plan.categories;
    if (action === "status") next = applyTaskStatus(plan.tasks, ids, value, statusRegistry);
    else {
      let invalid = false;
      const nextStartVal = combine(startDate, startTime);
      const nextEndVal = combine(endDate, endTime);
      let resolvedCategoryKey = value.trim();
      if (action === "category") {
        const resolved = resolveCategoryChoice(value, plan.categories, plan.tasks);
        if (!resolved) {
          setError("Select or type a category name.");
          return;
        }
        resolvedCategoryKey = resolved.key;
        nextCategories = ensureCategoryInMap(plan.categories, resolvedCategoryKey, plan.tasks);
      }
      next = plan.tasks.map(task => {
        if (task._deleted || !ids.has(task.id)) return task;
        if (action === "category") return { ...task, category: resolvedCategoryKey };
        if (action === "color") {
          const clean = sanitizeCssColor(value);
          if (clean) return { ...task, color: clean };
          const { color: _removed, ...rest } = task;
          return rest;
        }
        if (action === "assignee") return { ...task, assignee: value.trim() || undefined };
        const from = action === "shift" ? addDays(task.start, Number(value)) : nextStartVal === original?.start ? task.start : nextStartVal;
        const to = task.milestone ? from : action === "shift" ? addDays(task.end, Number(value)) : nextEndVal === original?.end ? task.end : nextEndVal;
        if (!isValidISODate(from) || !isValidISODate(to) || toEpochMinutes(from) > toEpochMinutes(to)) invalid = true;
        return { ...task, start: from, end: to };
      });
      if (invalid) { setError(t("check.invalidRange")); return; }
      if ((affectsDates || action === "assignee") && isAutoCascadeEnabled()) {
        next = resolveSchedule(next, { defaultGapDays: plan.meta?.defaultGapDays, calendar: plan.meta?.calendar,
          useWorkingDays: plan.meta?.useWorkingDays, people: plan.people, calendars: plan.calendars });
      }
    }
    triggerHaptic(action === "status" && value === "completed" && tasks.some(task => task.milestone) ? "success" : "light");
    onCommit({
      ...plan,
      ...(nextCategories !== plan.categories ? { categories: nextCategories } : {}),
      tasks: next
    });
    onClose();
  };

  return <Modal maxWidth={400} onClose={onClose}>
    <ModalHeader title={title} subtitle={single ? first.label || first.name || first.id : t("check.selectedTasks", { count: tasks.length })} />
    <form className="task-action-form" onSubmit={apply}>
      {action === "status" && (
        <div className="task-action-field">
          <span className="task-action-field-label">Status</span>
          <StatusSelect
            value={value}
            options={statusOptions}
            ariaLabel="Bulk task status"
            className="task-action-status-select"
            onChange={(nextStatus) => setValue(nextStatus)}
          />
        </div>
      )}
      {action === "category" && (
        <div className="task-action-field">
          <span className="task-action-field-label">Category</span>
          <OptionCombobox
            value={value}
            options={categoryItems}
            colored
            allowCreate
            createBadgeLabel="+ New category"
            newOptionColor={pickCategoryColor(
              plan.categories,
              value,
              categoryItems.map((c) => c.color).filter((color): color is string => Boolean(color))
            )}
            placeholder="Select or type a category..."
            ariaLabel="Bulk task category"
            onChange={(nextCat) => {
              setError("");
              setValue(nextCat);
            }}
          />
        </div>
      )}
      {action === "color" && (
        <div className="task-action-field">
          <span className="task-action-field-label">Task Color</span>
          <TaskColorPicker
            value={value}
            fallbackColor={
              (first?.category && sanitizeCssColor(plan.categories?.[first.category]?.color)) || "#38BDF8"
            }
            defaultLabel="Default (None)"
            onChange={setValue}
          />
        </div>
      )}
      {action === "assignee" && (
        <div className="task-action-field">
          <span className="task-action-field-label">Member</span>
          <OptionCombobox
            value={value}
            options={assigneeItems}
            allowCreate
            allowClear
            clearLabel="Unassigned (clear)"
            createBadgeLabel="+ Assign"
            placeholder="Select or type assignee..."
            emptyText="No project members yet — type a name"
            ariaLabel="Bulk task assignee"
            onChange={(nextAssignee) => setValue(nextAssignee)}
          />
        </div>
      )}
      {action === "shift" && <label>Calendar days<input type="number" step="1" required value={value} onChange={event => setValue(event.target.value)} />
        <small>Use a negative number to move tasks earlier.</small></label>}
      {action === "dates" && <>
        <label>{first?.milestone ? "Milestone date" : "Start date"}
          <div style={{ display: "flex", gap: 6 }}>
            <input type="date" required value={startDate} onChange={event => setStartDate(event.target.value)} style={{ flex: 1 }} />
            <input type="time" step="60" aria-label="Start time" value={startTime} onChange={event => setStartTime(event.target.value)} style={{ width: 120 }} />
          </div>
        </label>
        {!first?.milestone && <label>Finish date
          <div style={{ display: "flex", gap: 6 }}>
            <input type="date" required min={startDate} value={endDate} onChange={event => setEndDate(event.target.value)} style={{ flex: 1 }} />
            <input type="time" step="60" aria-label="Finish time" value={endTime} onChange={event => setEndTime(event.target.value)} style={{ width: 120 }} />
          </div>
        </label>}
      </>}
      {action === "delete" && <p>{t(single ? "check.deleteBodyOne" : "check.deleteBodyMany", { count: tasks.length })}</p>}
      {locked && <p role="status">{t("check.locked")}</p>}
      {error && <p role="alert">{error}</p>}
      <button className="btn-nav is-primary" type="submit" disabled={!tasks.length || locked || (action === "shift" && (!Number.isSafeInteger(Number(value)) || Number(value) === 0))}>
        {action === "delete" ? t("check.deleteSelected") : t("check.apply")}
      </button>
    </form>
  </Modal>;
}
