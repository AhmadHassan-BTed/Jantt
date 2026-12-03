import { TaskLayout, Task, Person, Team, TaskSortColumn, TaskSortConfig, TimelineLabels } from "../types";
import { InteractionController } from "../controller";
import { isTaskDone, sanitizeCssColor } from "../utils";
import type { AutoColorPlanContext } from "../auto-color";
import { resolveTaskAssignee } from "../team-resolver";
import { formatTimelineLabel, resolveTimelineLabels } from "../timeline-labels";
import { MIN_LABEL_WIDTH, MAX_LABEL_WIDTH } from "../constants";

export interface GridTableProps {
  taskLayouts: TaskLayout[];
  labelWidth: number;
  headerHeight: number;
  rowHeight: number;
  gridContainer: HTMLElement;
  getGridContainer?: () => HTMLElement | null;
  controller: InteractionController;
  showCritical?: boolean;
  autoColorContext?: AutoColorPlanContext;
  people?: Person[];
  teams?: Team[];
  taskSort?: TaskSortConfig | null;
  onSortChange?: (column: TaskSortColumn) => void;
  onTaskClick: (task: Task) => void;
  onTaskKeyOpen?: (task: Task) => void;
  onAddTask?: () => void;
  /** Keyboard resize of the table (splitter ArrowLeft/ArrowRight/Home/End); the splitter is focusable only when set. */
  onLabelWidthChange?: (width: number) => void;
  /** Localized table headers and type pills; omitted fields fall back to English. */
  labels?: Partial<TimelineLabels>;
}

/** Splitter keyboard step in px (Shift + arrow moves four steps). */
const SPLITTER_KEY_STEP = 16;
const FALLBACK_DOT_COLOR = "#64748B";

function span(className: string, text?: string): HTMLSpanElement {
  const el = document.createElement("span");
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function typePill(kind: "is-milestone" | "is-locked", text: string): HTMLSpanElement {
  const pill = span(`jantt-hover-type-pill ${kind}`, text);
  pill.style.fontSize = "9px";
  pill.style.padding = "0 4px";
  return pill;
}

/**
 * Builds the name cell of a row with DOM APIs only: plan text goes through textContent and colors
 * through allow-listed CSSOM assignments, so no plan value is ever parsed as markup.
 */
function buildNameCell(item: TaskLayout, isDone: boolean, props: GridTableProps, labels: TimelineLabels): HTMLElement {
  const cell = document.createElement("div");
  cell.className = "jantt-col-name";

  const dot = span("jantt-label-dot");
  const resolved = props.autoColorContext?.resolve(item.task, item.category.color);
  const useMuted = resolved ? resolved.isMutedCompleted : isDone;
  dot.style.background = useMuted
    ? "var(--jantt-bar-done, #64748B)"
    : resolved
    ? resolved.fillColor
    : sanitizeCssColor(item.task.color, sanitizeCssColor(item.category.color, FALLBACK_DOT_COLOR));
  if (resolved?.isAutoColored) dot.title = resolved.reason;
  cell.appendChild(dot);

  if (item.task.wbs) {
    const wbs = span("jantt-wbs-pill", String(item.task.wbs));
    wbs.style.cssText =
      "font-family: var(--jantt-font-mono); font-size: 10px; font-weight: 700; color: var(--jantt-text-muted); opacity: 0.8; margin-right: 4px;";
    cell.appendChild(wbs);
  }

  cell.appendChild(span("jantt-label-text", item.displayLabel));

  if (item.task.assignee) {
    const assigneeInfo = resolveTaskAssignee(item.task, props.people, props.teams);
    const avatar = span("jantt-assignee-avatar", assigneeInfo.initials);
    avatar.title = `${assigneeInfo.displayName}${assigneeInfo.team ? ` (${assigneeInfo.team.name})` : ""}`;
    avatar.style.background = sanitizeCssColor(assigneeInfo.avatarColor, FALLBACK_DOT_COLOR);
    cell.appendChild(avatar);
  }

  if (item.isMilestone) cell.appendChild(typePill("is-milestone", labels.milestone));
  if (item.task.locked) cell.appendChild(typePill("is-locked", labels.locked));
  return cell;
}

function sortIndicatorSvg(direction: "asc" | "desc" | null): string {
  if (direction === "asc") {
    return `<svg class="jantt-sort-icon is-asc" width="9" height="9" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 2.5L10 8.5H2L6 2.5Z" fill="currentColor"/></svg>`;
  }
  if (direction === "desc") {
    return `<svg class="jantt-sort-icon is-desc" width="9" height="9" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 9.5L2 3.5H10L6 9.5Z" fill="currentColor"/></svg>`;
  }
  return `<svg class="jantt-sort-icon is-idle" width="9" height="10" viewBox="0 0 12 14" fill="none" aria-hidden="true"><path d="M6 1.5L9.2 5.2H2.8L6 1.5Z" fill="currentColor"/><path d="M6 12.5L2.8 8.8H9.2L6 12.5Z" fill="currentColor"/></svg>`;
}

function buildSortHeaderCell(
  column: TaskSortColumn,
  label: string,
  description: string,
  align: "left" | "center",
  activeSort: TaskSortConfig | null | undefined,
  onSortChange: ((column: TaskSortColumn) => void) | undefined,
  labels: TimelineLabels,
  prefixHash?: boolean
): HTMLElement {
  const dir = activeSort?.column === column ? activeSort.direction : null;
  const cell = document.createElement("div");
  cell.className = `jantt-header-cell is-${align}`;

  const nextHint =
    dir === "asc"
      ? formatTimelineLabel(labels.sortAsc, { column: description })
      : dir === "desc"
      ? formatTimelineLabel(labels.sortDesc, { column: description })
      : formatTimelineLabel(labels.sortBy, { column: description });

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = `jantt-header-sort-btn is-${align}${dir ? ` is-sorted is-${dir}` : ""}`;
  btn.setAttribute("data-sort-col", column);
  btn.setAttribute("data-sort-dir", dir ?? "none");
  btn.setAttribute("aria-pressed", String(dir !== null));
  btn.title = nextHint;
  btn.setAttribute("aria-label", nextHint);
  btn.innerHTML = `
    ${prefixHash ? `<span class="jantt-header-hash" aria-hidden="true">#</span>` : ""}
    <span class="jantt-header-label"></span>
    ${sortIndicatorSvg(dir)}
  `;
  btn.querySelector(".jantt-header-label")!.textContent = label;
  if (onSortChange) {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      onSortChange(column);
    });
  } else {
    btn.disabled = true;
  }

  cell.appendChild(btn);
  return cell;
}

/**
 * Renders the sticky left multi-column table grid and draggable splitter.
 * The splitter is mounted inside the sticky column (anchored to its right edge) so it follows the
 * column through horizontal and vertical scrolling; `splitter` is returned for callers that need it.
 */
export function renderGridTable(props: GridTableProps): {
  labelCol: HTMLElement;
  splitter: HTMLElement;
} {
  const labels = resolveTimelineLabels(props.labels);
  const labelCol = document.createElement("div");
  labelCol.className = "jantt-label-column";
  labelCol.style.width = `${props.labelWidth}px`;

  // Sortable Column Header (# Task & Category | Days | Prog)
  const labelHeader = document.createElement("div");
  labelHeader.className = "jantt-label-header";
  labelHeader.style.height = `${props.headerHeight}px`;
  labelHeader.setAttribute("role", "group");
  labelHeader.setAttribute("aria-label", labels.sortColumns);
  labelHeader.append(
    buildSortHeaderCell(
      "wbs",
      labels.taskColumn,
      labels.sortWbs,
      "left",
      props.taskSort,
      props.onSortChange,
      labels,
      true
    ),
    buildSortHeaderCell(
      "days",
      labels.daysColumn,
      labels.sortDays,
      "center",
      props.taskSort,
      props.onSortChange,
      labels
    ),
    buildSortHeaderCell(
      "progress",
      labels.progressColumn,
      labels.sortProgress,
      "center",
      props.taskSort,
      props.onSortChange,
      labels
    )
  );
  labelCol.appendChild(labelHeader);

  // Rows
  props.taskLayouts.forEach((item) => {
    const isDone = isTaskDone(item.task);
    const isCrit = Boolean(props.showCritical && item.isCritical);
    const row = document.createElement("div");
    row.className = `jantt-label-row ${isDone ? "is-done" : ""} ${isCrit ? "is-critical" : ""}`;
    row.style.height = `${props.rowHeight}px`;
    row.setAttribute("data-row-id", item.task.id);

    const rawProgress: unknown = item.task.progress;
    const isBlankProgress = typeof rawProgress === "string" && rawProgress.trim() === "";
    const progressRatio = rawProgress === undefined || rawProgress === null || isBlankProgress ? NaN : Number(rawProgress);
    const progressPct = isDone
      ? "100%"
      : Number.isFinite(progressRatio)
      ? `${Math.round(Math.min(1, Math.max(0, progressRatio)) * 100)}%`
      : "-";

    const meta = document.createElement("div");
    meta.className = "jantt-col-meta";
    meta.textContent = item.durationLabel || `${Number(item.durationDays) || 0}d`;

    const progress = document.createElement("div");
    progress.className = "jantt-col-progress-pill";
    progress.textContent = progressPct;

    row.append(buildNameCell(item, isDone, props, labels), meta, progress);

    row.setAttribute("tabindex", "0");
    row.setAttribute("role", "button");
    row.setAttribute("aria-label", formatTimelineLabel(labels.openTaskDetails, { task: item.displayLabel }));

    row.addEventListener("click", () => props.onTaskClick(item.task));
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        (props.onTaskKeyOpen || props.onTaskClick)(item.task);
      }
    });

    // Synchronized row hover with escaped selector query
    const escapedTaskId = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(item.task.id) : item.task.id.replace(/"/g, '\\"');
    row.addEventListener("mouseenter", () => {
      row.classList.add("is-row-highlighted");
      const matchingGridRow = (props.getGridContainer?.() ?? props.gridContainer).querySelector(`[data-grid-row-id="${escapedTaskId}"]`);
      matchingGridRow?.classList.add("is-row-highlighted");
    });
    row.addEventListener("mouseleave", () => {
      row.classList.remove("is-row-highlighted");
      const matchingGridRow = (props.getGridContainer?.() ?? props.gridContainer).querySelector(`[data-grid-row-id="${escapedTaskId}"]`);
      matchingGridRow?.classList.remove("is-row-highlighted");
    });

    labelCol.appendChild(row);
  });

  // Optional Add Task row at bottom of table (static markup)
  if (props.onAddTask) {
    const addRow = document.createElement("div");
    addRow.className = "jantt-label-row jantt-label-add-row";
    addRow.style.height = `${Math.min(props.rowHeight, 38)}px`;
    addRow.title = labels.addTaskTitle;
    addRow.innerHTML = `
      <div class="jantt-col-name" style="color: var(--jantt-accent); font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <line x1="12" y1="5" x2="12" y2="19"></line>
          <line x1="5" y1="12" x2="19" y2="12"></line>
        </svg>
        <span></span>
      </div>
      <div></div>
      <div></div>
    `;
    addRow.querySelector("span")!.textContent = labels.addTask;
    addRow.setAttribute("tabindex", "0");
    addRow.setAttribute("role", "button");
    addRow.setAttribute("aria-label", labels.addTaskTitle);
    addRow.addEventListener("click", () => props.onAddTask?.());
    addRow.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        props.onAddTask?.();
      }
    });
    labelCol.appendChild(addRow);
  }

  // Draggable Splitter (positioned by CSS against the sticky column's right edge)
  const splitter = document.createElement("div");
  splitter.className = "jantt-splitter";
  splitter.title = labels.resizeTable;
  splitter.setAttribute("role", "separator");
  splitter.setAttribute("aria-orientation", "vertical");
  splitter.setAttribute("aria-label", labels.resizeTableAria);
  splitter.setAttribute("aria-valuemin", String(MIN_LABEL_WIDTH));
  splitter.setAttribute("aria-valuemax", String(MAX_LABEL_WIDTH));
  splitter.setAttribute("aria-valuenow", String(Math.round(props.labelWidth)));
  // Identifies the splitter for focus restoration across re-renders
  splitter.setAttribute("data-jantt-splitter", "");
  splitter.addEventListener("pointerdown", (e) => {
    props.controller.startSplitterDrag(e, props.labelWidth);
  });

  const onLabelWidthChange = props.onLabelWidthChange;
  if (onLabelWidthChange) {
    splitter.tabIndex = 0;
    splitter.title = labels.resizeTableKeys;
    splitter.addEventListener("keydown", (e) => {
      const step = SPLITTER_KEY_STEP * (e.shiftKey ? 4 : 1);
      let next: number | null = null;
      if (e.key === "ArrowLeft") next = props.labelWidth - step;
      else if (e.key === "ArrowRight") next = props.labelWidth + step;
      else if (e.key === "Home") next = MIN_LABEL_WIDTH;
      else if (e.key === "End") next = MAX_LABEL_WIDTH;
      if (next === null) return;
      e.preventDefault();
      onLabelWidthChange(next);
    });
  }
  labelCol.appendChild(splitter);

  return { labelCol, splitter };
}
