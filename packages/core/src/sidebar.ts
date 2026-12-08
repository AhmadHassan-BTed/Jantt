import { Task, Category, CategoriesMap, DependencyItem, Person, Team, TimeFormat, NoteItem, AutoColorConfig } from "./types";
import {
  AUTO_COLOR_STRATEGIES,
  TASK_COLOR_SWATCHES,
  isAutoColorActive,
  normalizeAutoColorConfig,
  toHexColorInputValue
} from "./auto-color";
import {
  diffDays,
  addDays,
  addMinutes,
  taskDurationDays,
  taskDurationMinutes,
  formatDurationLabel,
  formatHumanDate,
  formatTimeOfDay,
  formatTimestampWithFormat,
  getDatePart,
  getTimePart,
  hasTimeComponent,
  toEpochMinutes
} from "./date-math";
import { resolveSchedule, ResolveScheduleOptions } from "./resolver";
import { getDependsOnItems, getTaskDependencyRelations, parseDependencyRelation, TaskIdLookup } from "./dependencies";
import { escapeHtml, syncTaskProgressAndStatus } from "./utils";
import { sanitizeCssColor } from "./layout";
import { constrainedStart, dependencyItemFor } from "./controller/contracts";
import {
  areTagListsEqual,
  collectPlanTags,
  commitPendingTagInput,
  filterTagSuggestions,
  normalizeTagsList,
  resolveTagToAdd
} from "./tags";
import { getTaskStatusMeta, WORKFLOW_STATUS_OPTIONS, type WorkflowStatus } from "./status";
import { formatResolvedStatusLabel, resolveTaskStatus, type StatusRegistry } from "./custom-status";
import {
  collectPlanCustomAttributes,
  filterCustomAttributeKeySuggestions,
  filterCustomAttributeValueSuggestions,
  formatCustomFieldValue,
  getCustomAttributeValues,
  parseCustomFieldValue
} from "./custom-fields";
import {
  collectPlanAssignees,
  collectPlanCategories,
  DEFAULT_CATEGORY_COLOR,
  filterAssigneeSuggestions,
  filterCategorySuggestions,
  getTaskPriorityMeta,
  pickCategoryColor,
  PRIORITY_META_OPTIONS,
  resolveCategoryChoice,
  type PlanAssigneeOption
} from "./field-options";
import { formatTimelineLabel, resolveIntlLocale } from "./timeline-labels";

const SIDEBAR_LABELS = {
  startTime: "Start time",
  endTime: "End time",
  toggleAmPm: "Toggle AM/PM",
  pickCategory: "Select or type a category...",
  showCategories: "Show categories",
  customColor: "Custom task color",
  customColorValue: "Custom color hex or CSS color",
  tags: "Tags",
  pickTag: "Select or type a tag...",
  showAssignees: "Show assignees",
  attributeOptions: "Custom attribute options",
  showAttributeNames: "Show existing attribute names",
  showAttributeValues: "Show existing attribute values",
  openNote: "Open in Notes view",
  untitledNote: "Untitled Note",
  waiting: "Waiting",
  onHold: "On Hold",
  attentionNeeded: "Attention Needed",
  skipped: "Skipped",
  canceled: "Canceled",
  aborted: "Aborted",
  locked: "Locked",
  readOnly: "Read-Only",
  urgent: "Urgent",
  milestone: "Milestone",
  readOnlyHint: "You are in Read-Only Viewer mode. Task attributes cannot be modified.",
  name: "Task Name / Label",
  category: "Category",
  start: "Start Date & Time",
  end: "End Date & Time",
  duration: "Calculated Span:",
  assignee: "Assignee / Owner",
  priority: "Priority",
  wbs: "WBS Code",
  cost: "Estimated Budget / Cost ($)",
  status: "Status",
  progress: "Progress",
  notes: "Notes & Description",
  attributes: "Custom Attributes",
  deleteTask: "Delete Task",
  save: "Save Changes",
  independent: "None (Independent Task)",
  addPrerequisite: "+ Add Prerequisite Dependency...",
  noAttributes: "No custom attributes defined.",
  add: "+ Add",
  unsaved: "You have unsaved changes. Save your changes or discard them.",
  discard: "Discard",
  closeTitle: "Close Sidebar (Esc)",
  closeDetails: "Close task details",
  assigneeExample: "e.g. Sarah Chen",
  wbsExample: "e.g. 1.2",
  notesPlaceholder: "Add task notes or updates...",
  dependencyKind: "Dependency type and lag",
  removeDependency: "Remove dependency",
  removeAttribute: "Remove attribute",
  newAttributeName: "New attribute name",
  attributeNameExample: "Attribute name (e.g. depth)",
  newAttributeValue: "New attribute value",
  attributeValueExample: "Value (e.g. 45m)",
  dialog: "Task details: {task}",
  general: "General",
  none: "(none)",
  noPriority: "None",
  low: "Low",
  medium: "Medium",
  high: "High",
  urgentPriority: "Urgent (Critical)",
  notStarted: "Not Started",
  inProgress: "In Progress",
  submitted: "Submitted",
  completed: "Completed",
  blocked: "Blocked",
  oneDay: "{days} day",
  manyDays: "{days} days",
  prerequisites: "Prerequisite Dependencies",
  close: "Close",
  cancel: "Cancel",
  removeDependencyOn: "Remove dependency on {task}",
  ends: "Ends: {date}",
  conflict: "Dependency Timing Conflict:",
  conflictDetail: "Starts on {start}, but its prerequisites allow {allowed} at the earliest.",
  alignStart: "Align Start Date to {date}",
  removeAttributeNamed: "Remove attribute {name}",
  confirmDelete: "Are you sure you want to delete task \"{task}\"?",
  readOnlyError: "This chart is read-only; task changes are not saved.",
  lockedError: "Task \"{id}\" is locked; unlock it before changing its schedule.",
  notesEmptyHint: "Keep timestamped notes, logs, and @mentions linked directly to this task.",
  allDayOptional: "All day (optional time)",
  allDay: "All day",
  clearTimeTitle: "Clear time (all day)",
  taskNotes: "Task Notes",
  addNote: "Add Note",
  manageNotes: "Manage Notes ({count})"
};

export type TaskSidebarLabelKey = keyof typeof SIDEBAR_LABELS;
type TaskSidebarText = (key: TaskSidebarLabelKey, values?: Record<string, string | number>) => string;

export interface TaskSidebarOptions {
  /** Translates task details UI. Return undefined to use the English message for a key. */
  translate?: (key: TaskSidebarLabelKey) => string | undefined;
  locale?: string;
  intlLocale?: string;
  dir?: "ltr" | "rtl";
  task: Task;
  allTasks?: Task[];
  /** Existing tags across the whole plan (tasks + notes) offered in the Tags dropdown. */
  allTags?: string[];
  /** Existing custom attribute keys and suggested values offered in Custom Attributes dropdowns. */
  allCustomFields?: Record<string, readonly string[]>;
  /** Team members offered in the Assignee combobox (in addition to existing task assignees). */
  people?: Person[];
  /** Functional teams used to annotate Assignee options with team name & color. */
  teams?: Team[];
  categories: CategoriesMap;
  container?: HTMLElement;
  theme?: Record<string, string>;
  themeClassName?: string;
  readOnly?: boolean;
  timeFormat?: TimeFormat;
  /** Active worksheet Auto-Color config (used to surface a non-destructive preservation note). */
  autoColor?: AutoColorConfig;
  /** Preferred desktop drawer width in pixels (defaults to saved width or 520px). */
  width?: number;
  /** Invoked when the user finishes resizing the drawer via drag handle or keyboard. */
  onWidthChange?: (width: number) => void;
  /** Notes attached to this task (rendered near the bottom of the inspector). */
  taskNotes?: NoteItem[];
  /** Invoked when the user clicks "Add Note" in the task inspector. */
  onAddNote?: (task: Task) => void;
  /** Invoked when the user opens a linked note or clicks "Manage Notes" for this task. */
  onOpenTaskNotes?: (task: Task, noteId?: string) => void;
  /**
   * Scheduling rules (gap, working calendars) used to flag dependency timing conflicts.
   * Defaults to the standard project gap.
   */
  scheduleOptions?: ResolveScheduleOptions;
  /**
   * The plan's statuses (`getStatusRegistry(plan)`): the Status menu offers the board's custom
   * statuses after the built-ins, and an automatic status shows what it resolves to now.
   */
  statusRegistry?: StatusRegistry;
  onSave: (updatedTask: Task) => void;
  onDelete?: (taskId: string) => void;
  onClose: () => void;
  /** Receives edits that were rejected (read-only chart, locked task). */
  onError?: (error: Error) => void;
  customRenderer?: (
    task: Task,
    container: HTMLElement,
    api: {
      updateTask: (patch: Partial<Task>) => void;
      close: () => void;
      /** True when the chart is read-only: `updateTask` is then a no-op. */
      readOnly: boolean;
      /** True when the task is locked: schedule fields (dates, dependencies) cannot be changed. */
      locked: boolean;
    }
  ) => void;
}

export interface TaskSidebarInstance {
  close: () => void;
  /** Requests a user-initiated dismissal. Returns false while unsaved edits await confirmation. */
  requestDismiss: () => boolean;
  element: HTMLElement;
}

/** Fields a locked task protects from edits. */
const SCHEDULE_FIELDS = ["start", "end", "dependsOn", "milestone"] as const;
const STATUS_LABELS: Record<WorkflowStatus, TaskSidebarLabelKey> = {
  "not-started": "notStarted",
  "in-progress": "inProgress",
  "waiting": "waiting",
  "on-hold": "onHold",
  "attention-needed": "attentionNeeded",
  "blocked": "blocked",
  "submitted": "submitted",
  "completed": "completed",
  "skipped": "skipped",
  "canceled": "canceled",
  "aborted": "aborted",
};
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const CLOSE_ANIMATION_MS = 180;

export const DEFAULT_TASK_SIDEBAR_WIDTH = 520;
export const MIN_TASK_SIDEBAR_WIDTH = 340;
export const MAX_TASK_SIDEBAR_WIDTH = 860;
export const TASK_SIDEBAR_WIDTH_STORAGE_KEY = "jantt_task_sidebar_width";

let sidebarInstanceCounter = 0;

function getViewportMaxSidebarWidth(): number {
  if (typeof window === "undefined" || !Number.isFinite(window.innerWidth) || window.innerWidth <= 0) {
    return MAX_TASK_SIDEBAR_WIDTH;
  }
  return Math.max(MIN_TASK_SIDEBAR_WIDTH, Math.min(MAX_TASK_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.94)));
}

function clampTaskSidebarWidth(rawWidth: number): number {
  const maxWidth = getViewportMaxSidebarWidth();
  if (!Number.isFinite(rawWidth)) return Math.min(DEFAULT_TASK_SIDEBAR_WIDTH, maxWidth);
  return Math.max(MIN_TASK_SIDEBAR_WIDTH, Math.min(maxWidth, Math.round(rawWidth)));
}

function readPersistedSidebarWidth(): number | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const saved = window.localStorage.getItem(TASK_SIDEBAR_WIDTH_STORAGE_KEY);
    if (!saved) return null;
    const parsed = Number(saved);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function persistSidebarWidth(width: number): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(TASK_SIDEBAR_WIDTH_STORAGE_KEY, String(width));
  } catch {
    // Ignore storage quota or sandbox restrictions
  }
}

/**
 * Creates and mounts a slide-out Task Details Sidebar / Drawer with full multi-dependency management.
 */
export function createTaskSidebar(options: TaskSidebarOptions): TaskSidebarInstance {
  const {
    task,
    allTasks = [],
    allTags,
    allCustomFields,
    people,
    teams,
    categories,
    container,
    theme,
    themeClassName,
    readOnly = false,
    timeFormat = "12h",
    autoColor,
    taskNotes = [],
    onAddNote,
    onOpenTaskNotes,
    scheduleOptions,
    statusRegistry,
    onSave,
    onDelete,
    onClose,
    onError,
    customRenderer
  } = options;

  const text: TaskSidebarText = (key, values) => {
    const template = options.translate?.(key) ?? SIDEBAR_LABELS[key];
    return values ? formatTimelineLabel(template, values) : template;
  };

  let currentTask: Task = {
    ...task,
    fields: task.fields ? { ...task.fields } : {}
  };

  const isCustomContainer = Boolean(container);
  const uid = `jantt-sidebar-${++sidebarInstanceCounter}`;
  const focusedAtOpen = document.activeElement as HTMLElement | null;
  const opener = focusedAtOpen && focusedAtOpen !== document.body ? focusedAtOpen : null;

  // Wrapper element
  const backdrop = document.createElement("div");
  backdrop.className = isCustomContainer
    ? `jantt-sidebar-embedded-wrap ${themeClassName || ""}`
    : `jantt-sidebar-backdrop ${themeClassName || ""}`;
  backdrop.setAttribute("role", "dialog");
  if (options.locale) backdrop.lang = options.locale;
  if (options.dir) backdrop.dir = options.dir;
  backdrop.setAttribute("aria-label", text("dialog", { task: task.label || task.name || task.id }));
  if (!isCustomContainer) backdrop.setAttribute("aria-modal", "true");

  const sidebarEl = document.createElement("aside");
  sidebarEl.className = `jantt-sidebar-drawer ${themeClassName || ""}`;
  sidebarEl.tabIndex = -1;
  backdrop.appendChild(sidebarEl);

  // Apply custom theme CSS variables if provided
  if (theme) {
    Object.entries(theme).forEach(([k, v]) => {
      const varName = k.startsWith("--") ? k : `--jantt-${k}`;
      backdrop.style.setProperty(varName, v);
      sidebarEl.style.setProperty(varName, v);
    });
  }

  let releaseSwipe: (() => void) | undefined;
  let releaseResize: (() => void) | undefined;
  let releaseFormListeners: (() => void) | undefined;
  let closed = false;
  let form: SidebarForm | null = null;
  let discardArmed = false;
  const openedAt = Date.now();
  let pointerDownTarget: EventTarget | null = null;
  let activeWidth = clampTaskSidebarWidth(
    typeof options.width === "number" && Number.isFinite(options.width)
      ? options.width
      : (readPersistedSidebarWidth() ?? DEFAULT_TASK_SIDEBAR_WIDTH)
  );
  if (!isCustomContainer) {
    sidebarEl.style.width = `${activeWidth}px`;
    sidebarEl.dataset.compact = activeWidth < 430 ? "true" : "false";
  }

  const restoreFocus = () => {
    const active = document.activeElement;
    if (active && active !== document.body && !backdrop.contains(active)) return; // user moved on
    if (opener?.isConnected) {
      opener.focus({ preventScroll: true });
      return;
    }
    // The bar that opened the drawer was usually re-rendered: focus its replacement.
    const bars = document.querySelectorAll<HTMLElement>(".jantt-task-bar[data-task-id], .jantt-milestone[data-task-id]");
    Array.from(bars).find((el) => el.dataset.taskId === task.id)?.focus({ preventScroll: true });
  };

  // Idempotent; listeners are removed and onClose fires right away (only the DOM removal waits
  // for the exit animation), so a host that opens a new drawer immediately stays consistent.
  const close = () => {
    if (closed) return;
    closed = true;
    releaseSwipe?.();
    releaseResize?.();
    releaseFormListeners?.();
    document.removeEventListener("keydown", onKeyDown);
    if (sidebarEl.style.transform !== "translateY(100%)") sidebarEl.style.removeProperty("animation");
    sidebarEl.classList.add("is-closing");
    restoreFocus();
    setTimeout(() => backdrop.remove(), CLOSE_ANIMATION_MS);
    onClose();
  };

  /** Escape, backdrop click or swipe: never silently drops unsaved edits. Returns true when closed. */
  const requestDismiss = (): boolean => {
    if (!form || readOnly || discardArmed || !form.isDirty()) {
      close();
      return true;
    }
    discardArmed = true;
    form.showUnsavedNotice(close);
    return false;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      requestDismiss();
    } else if (e.key === "Tab" && !isCustomContainer) {
      trapTab(e, sidebarEl);
    }
  };

  document.addEventListener("keydown", onKeyDown);

  if (!isCustomContainer) {
    backdrop.addEventListener("pointerdown", (e) => {
      pointerDownTarget = e.target;
    });
    backdrop.addEventListener("click", (e) => {
      if (e.target !== backdrop) return;
      if (pointerDownTarget && pointerDownTarget !== backdrop) {
        pointerDownTarget = null;
        return;
      }
      if (Date.now() - openedAt < 180 && pointerDownTarget !== backdrop) return;
      pointerDownTarget = null;
      requestDismiss();
    });
  }

  if (customRenderer) {
    customRenderer(currentTask, sidebarEl, {
      updateTask: (patch) => {
        if (readOnly) {
          onError?.(new Error(text("readOnlyError")));
          return;
        }
        if (currentTask.locked && patch.locked !== false && SCHEDULE_FIELDS.some((key) => key in patch)) {
          onError?.(new Error(text("lockedError", { id: currentTask.id })));
          return;
        }
        currentTask = { ...currentTask, ...patch };
        onSave(currentTask);
      },
      close,
      readOnly,
      locked: Boolean(currentTask.locked)
    });
  } else {
    form = renderDefaultSidebarContent(sidebarEl, {
      task: currentTask,
      original: task,
      text,
      locale: options.intlLocale ?? options.locale,
      allTasks,
      allTags,
      allCustomFields,
      people,
      teams,
      categories,
      readOnly,
      timeFormat,
      autoColor,
      taskNotes,
      uid,
      scheduleOptions,
      statusRegistry,
      onAddNote: onAddNote ? () => onAddNote(currentTask) : undefined,
      onOpenTaskNotes: onOpenTaskNotes ? (noteId?: string) => onOpenTaskNotes(currentTask, noteId) : undefined,
      onSave: (updated) => {
        currentTask = updated;
        onSave(updated);
        close();
      },
      onDelete: onDelete
        ? () => {
            onDelete(currentTask.id);
            close();
          }
        : undefined,
      onClose: close,
      onDismiss: requestDismiss
    });
    releaseFormListeners = form.dispose;
  }

  const mountTarget = container || document.body;
  if (!isCustomContainer && typeof document !== "undefined") {
    // A document-level task drawer is a singleton modal. If one is already open, remove it.
    document.querySelectorAll(".jantt-sidebar-backdrop").forEach((el) => {
      el.remove();
    });
  }
  mountTarget.appendChild(backdrop);

  if (!isCustomContainer) {
    releaseSwipe = bindSheetSwipe(sidebarEl, requestDismiss);
    releaseResize = bindSidebarResizer(sidebarEl, {
      initialWidth: activeWidth,
      onApply: (nextWidth, persist) => {
        activeWidth = nextWidth;
        if (persist) {
          persistSidebarWidth(nextWidth);
          options.onWidthChange?.(nextWidth);
        }
      }
    });
  }
  sidebarEl.focus({ preventScroll: true });

  return {
    close,
    requestDismiss,
    element: sidebarEl
  };
}

/** Keeps Tab / Shift+Tab focus inside the modal drawer. */
function trapTab(e: KeyboardEvent, root: HTMLElement) {
  const focusables = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
  if (focusables.length === 0) {
    e.preventDefault();
    root.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || active === root || !root.contains(active))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || !root.contains(active))) {
    e.preventDefault();
    first.focus();
  }
}

/**
 * Left-edge desktop resize splitter: drag horizontally or use ArrowLeft/ArrowRight/Home/End
 * keys to adjust the task drawer width smoothly without overflowing.
 */
function bindSidebarResizer(
  sidebarEl: HTMLElement,
  hooks: { initialWidth: number; onApply: (width: number, persist: boolean) => void }
): () => void {
  const resizerEl = document.createElement("div");
  resizerEl.className = "jantt-sidebar-resizer";
  resizerEl.setAttribute("role", "separator");
  resizerEl.setAttribute("aria-orientation", "vertical");
  resizerEl.setAttribute("aria-label", "Resize task details sidebar");
  resizerEl.setAttribute("aria-valuemin", String(MIN_TASK_SIDEBAR_WIDTH));
  resizerEl.setAttribute("aria-valuemax", String(getViewportMaxSidebarWidth()));
  resizerEl.setAttribute("aria-valuenow", String(hooks.initialWidth));
  resizerEl.title = "Drag to resize panel (double-click to reset)";
  resizerEl.tabIndex = 0;
  resizerEl.innerHTML = '<span class="jantt-sidebar-resizer-grip" aria-hidden="true"></span>';
  sidebarEl.prepend(resizerEl);

  let currentWidth = hooks.initialWidth;
  let dragging = false;
  let startX = 0;
  let startWidth = hooks.initialWidth;

  const setWidth = (raw: number, persist: boolean) => {
    currentWidth = clampTaskSidebarWidth(raw);
    sidebarEl.style.width = `${currentWidth}px`;
    sidebarEl.dataset.compact = currentWidth < 430 ? "true" : "false";
    resizerEl.setAttribute("aria-valuenow", String(currentWidth));
    resizerEl.setAttribute("aria-valuemax", String(getViewportMaxSidebarWidth()));
    hooks.onApply(currentWidth, persist);
  };

  const stopDrag = (persist: boolean) => {
    if (!dragging) return;
    dragging = false;
    sidebarEl.classList.remove("is-resizing");
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    if (persist) hooks.onApply(currentWidth, true);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!dragging) return;
    const deltaX = startX - e.clientX;
    setWidth(startWidth + deltaX, false);
  };

  const onPointerUp = () => stopDrag(true);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    dragging = true;
    startX = e.clientX;
    const measured = sidebarEl.getBoundingClientRect?.().width;
    startWidth = Number.isFinite(measured) && measured > 0 ? measured : currentWidth;
    sidebarEl.classList.add("is-resizing");
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
  };

  const onDoubleClick = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setWidth(DEFAULT_TASK_SIDEBAR_WIDTH, true);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 48 : 24;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      e.stopPropagation();
      setWidth(currentWidth + step, true);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
      setWidth(currentWidth - step, true);
    } else if (e.key === "Home") {
      e.preventDefault();
      e.stopPropagation();
      setWidth(DEFAULT_TASK_SIDEBAR_WIDTH, true);
    } else if (e.key === "End") {
      e.preventDefault();
      e.stopPropagation();
      setWidth(getViewportMaxSidebarWidth(), true);
    }
  };

  const onWindowResize = () => {
    const clamped = clampTaskSidebarWidth(currentWidth);
    sidebarEl.dataset.compact = clamped < 430 ? "true" : "false";
    resizerEl.setAttribute("aria-valuemax", String(getViewportMaxSidebarWidth()));
    if (clamped !== currentWidth) {
      setWidth(clamped, false);
    }
  };

  resizerEl.addEventListener("pointerdown", onPointerDown);
  resizerEl.addEventListener("dblclick", onDoubleClick);
  resizerEl.addEventListener("keydown", onKeyDown);
  window.addEventListener("resize", onWindowResize);

  return () => {
    stopDrag(false);
    resizerEl.removeEventListener("pointerdown", onPointerDown);
    resizerEl.removeEventListener("dblclick", onDoubleClick);
    resizerEl.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("resize", onWindowResize);
  };
}

/**
 * Mobile bottom sheet: dragging the pull handle or header down dismisses the sheet.
 * Only active while the pull handle is displayed (the bottom-sheet layout).
 */
function bindSheetSwipe(sheet: HTMLElement, requestDismiss: () => boolean) {
  const handle = sheet.querySelector<HTMLElement>(".jantt-sidebar-pull-handle");
  if (!handle) return;
  const grips = [handle, sheet.querySelector<HTMLElement>(".jantt-sidebar-header")].filter(
    (el): el is HTMLElement => Boolean(el)
  );

  let pointerId: number | null = null;
  let startY = 0;
  let lastY = 0, lastTime = 0, velocity = 0, dy = 0, height = 1;
  const backdrop = sheet.parentElement;
  function onMove(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    velocity = .35 * velocity + .65 * (e.clientY - lastY) / Math.max(1, e.timeStamp - lastTime);
    lastY = e.clientY;
    lastTime = e.timeStamp;
    dy = e.clientY - startY;
    const offset = dy < 0 ? -Math.min(14, Math.sqrt(-dy)) : Math.min(dy, height) + Math.sqrt(Math.max(0, dy - height));
    sheet.style.transform = `translate3d(0,${offset}px,0)`;
    backdrop?.style.setProperty("--sheet-opacity", String(Math.max(0, 1 - Math.max(0, offset) / height)));
  }
  function release() {
    pointerId = null;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onEnd);
    window.removeEventListener("pointercancel", onEnd);
  }
  function onEnd(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    release();
    sheet.style.transition = "transform 220ms cubic-bezier(.2,.85,.25,1.08)";
    const flick = dy > 22 && e.timeStamp - lastTime < 125 && velocity > .45;
    if (e.type === "pointerup" && (dy > height * .3 || flick)) {
      sheet.style.setProperty("animation", "none", "important");
      sheet.style.transform = "translateY(100%)";
      if (requestDismiss()) { backdrop?.style.setProperty("--sheet-opacity", "0"); return; }
    }
    backdrop?.style.removeProperty("--sheet-opacity");
    sheet.style.transform = "";
  }
  function onStart(e: PointerEvent) {
    if (pointerId !== null || !e.isPrimary || e.button !== 0 || !handle?.offsetHeight) return;
    if ((e.target as Element).closest("button, input, select, textarea, a[href]")) return;
    pointerId = e.pointerId;
    startY = lastY = e.clientY;
    lastTime = e.timeStamp;
    height = Math.max(1, sheet.offsetHeight);
    dy = velocity = 0;
    sheet.style.setProperty("animation", "none", "important");
    sheet.style.transition = "none";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  }
  for (const grip of grips) {
    grip.style.touchAction = "none";
    grip.addEventListener("pointerdown", onStart);
  }
  return () => {
    release();
    for (const grip of grips) grip.removeEventListener("pointerdown", onStart);
  };
}

interface SidebarForm {
  /** True when the form differs from the task it was opened with. */
  isDirty: () => boolean;
  /** Shows an inline "unsaved changes" notice with a Discard action. */
  showUnsavedNotice: (discard: () => void) => void;
  /** Cleans up global listeners attached by dropdown controls. */
  dispose: () => void;
}

interface SidebarContentProps {
  text: TaskSidebarText;
  locale?: string;
  task: Task;
  original: Task;
  allTasks: Task[];
  allTags?: string[];
  allCustomFields?: Record<string, readonly string[]>;
  people?: Person[];
  teams?: Team[];
  categories: CategoriesMap;
  readOnly: boolean;
  timeFormat: TimeFormat;
  autoColor?: AutoColorConfig;
  taskNotes: NoteItem[];
  uid: string;
  scheduleOptions?: ResolveScheduleOptions;
  statusRegistry?: StatusRegistry;
  onAddNote?: () => void;
  onOpenTaskNotes?: (noteId?: string) => void;
  onSave: (task: Task) => void;
  onDelete?: () => void;
  onClose: () => void;
  onDismiss: () => void;
}

function formatDependencyKind(item: DependencyItem, knownIds: TaskIdLookup): string {
  const rel = parseDependencyRelation(item, knownIds);
  if (!rel || (rel.type === "FS" && !rel.explicitLag && rel.lagDays === 0)) return "";
  const lag = rel.lagDays === 0 ? (rel.explicitLag ? "+0d" : "") : `${rel.lagDays > 0 ? "+" : ""}${rel.lagDays}d`;
  return `${rel.type}${lag}`;
}

/**
 * Renders the full task inspector with multi-dependency management and conflict detection.
 * Only fields the user actually changed are written back on save.
 */
function renderDefaultSidebarContent(container: HTMLElement, props: SidebarContentProps): SidebarForm {
  const {
    task,
    original,
    allTasks,
    allTags,
    allCustomFields,
    people,
    teams,
    categories,
    readOnly,
    timeFormat,
    autoColor,
    taskNotes,
    uid,
    scheduleOptions,
    statusRegistry,
    onAddNote,
    onOpenTaskNotes,
    onSave,
    onDelete,
    onClose,
    text,
    locale
  } = props;
  const html: TaskSidebarText = (key, values) => escapeHtml(text(key, values));
  const intlTag = resolveIntlLocale(locale);
  const number = new Intl.NumberFormat(intlTag);
  const linkedNotes = (Array.isArray(taskNotes) ? taskNotes : [])
    .filter((n) => n && !n._deleted && (!Array.isArray(n.task_ids) || n.task_ids.includes(task.id)))
    .slice()
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      const ta = new Date(a.updatedAt || a.timestamp || a.createdAt || 0).getTime() || 0;
      const tb = new Date(b.updatedAt || b.timestamp || b.createdAt || 0).getTime() || 0;
      return tb - ta;
    });
  const showTaskNotesSection = Boolean(onAddNote || onOpenTaskNotes || linkedNotes.length > 0);
  const taskNotePreviewHtml =
    linkedNotes.length > 0
      ? `<div class="jantt-sidebar-notes-list">${linkedNotes
          .slice(0, 3)
          .map((note) => {
            const noteColor = sanitizeCssColor(note.color, "#38BDF8");
            const noteTitle = String(note.title || "").trim() || text("untitledNote");
            const tsIso = note.timestamp || note.updatedAt || note.createdAt;
            const tsLabel = formatTimestampWithFormat(tsIso, timeFormat, false);
            return `<button type="button" class="jantt-sidebar-note-row" data-task-note-id="${escapeHtml(note.id)}" title="${html("openNote")}">
              <span class="jantt-sidebar-note-dot" style="background: ${noteColor};"></span>
              <span class="jantt-sidebar-note-title">${escapeHtml(noteTitle)}</span>
              ${tsLabel ? `<span class="jantt-sidebar-note-time">${escapeHtml(tsLabel)}</span>` : ""}
            </button>`;
          })
          .join("")}</div>`
      : `<p class="jantt-sidebar-notes-empty">${html("notesEmptyHint")}</p>`;
  const hasCategory = typeof task.category === "string" && Object.prototype.hasOwnProperty.call(categories, task.category);
  const cat: Category | undefined = hasCategory ? categories[task.category] : undefined;
  const catLabel = String(cat?.label || task.category || text("general"));
  const catColor = sanitizeCssColor(cat?.color, "#38BDF8");
  const editLocked = readOnly || Boolean(task.locked);
  const disabledIf = (flag: boolean) => (flag ? "disabled" : "");
  const labelId = (name: string) => `${uid}-${name}`;

  const liveTasks = allTasks.filter((t) => t && !t._deleted);
  const taskById = new Map(liveTasks.map((t) => [t.id, t] as [string, Task]));
  // Every id of the plan, so links to ids such as "model-3d" are not read as lag shorthand.
  const knownIds = new Set<string>([task.id]);
  allTasks.forEach((t) => {
    if (t) knownIds.add(t.id);
  });

  // Tasks that (transitively) depend on this one cannot become its prerequisites (no cycles).
  const dependentsOf = new Map<string, string[]>();
  liveTasks.forEach((t) => {
    getTaskDependencyRelations(t, knownIds).forEach((rel) => {
      const list = dependentsOf.get(rel.id);
      if (list) list.push(t.id);
      else dependentsOf.set(rel.id, [t.id]);
    });
  });
  const successors = new Set<string>();
  const stack = [task.id];
  while (stack.length > 0) {
    for (const s of dependentsOf.get(stack.pop()!) ?? []) {
      if (!successors.has(s)) {
        successors.add(s);
        stack.push(s);
      }
    }
  }

  // Dependencies are edited as their raw items, so typed links (SS/FF/SF, lag) survive a save.
  let depItems: DependencyItem[] = (getDependsOnItems(task.dependsOn) as unknown[]).filter(
    (item): item is DependencyItem => parseDependencyRelation(item, knownIds) !== null
  );
  let depsDirty = false;

  const combineDateTime = (dateVal: string, timeVal: string): string => (dateVal && timeVal ? `${dateVal}T${timeVal}` : dateVal);
  const startDateInit = getDatePart(task.start);
  const startTimeInit = getTimePart(task.start);
  const endDateInit = getDatePart(task.end);
  const endTimeInit = getTimePart(task.end);
  const initialStartCanonical = combineDateTime(startDateInit, startTimeInit);
  const initialEndCanonical = combineDateTime(endDateInit, endTimeInit);

  const initial = {
    label: task.label || task.name || task.id,
    category: typeof task.category === "string" ? task.category : "",
    color: sanitizeCssColor(task.color) || "",
    start: initialStartCanonical || task.start,
    end: initialEndCanonical || task.end,
    status: typeof task.status === "string" ? task.status : "",
    priority: typeof task.priority === "string" ? task.priority : "",
    cost: typeof task.estimatedCost === "number" && Number.isFinite(task.estimatedCost) ? String(task.estimatedCost) : "",
    progress: Math.round(Math.max(0, Math.min(1, Number.isFinite(task.progress) ? (task.progress as number) : 0)) * 100)
  };
  let selectedTaskColor = initial.color;

  const availableCategories = collectPlanCategories(categories, [task, ...allTasks]);
  const matchedInitCategory = availableCategories.find((c) => c.key === initial.category);
  const initialCategoryLabel = matchedInitCategory ? matchedInitCategory.label : initial.category;
  const initialCategoryColor = matchedInitCategory
    ? matchedInitCategory.color
    : initial.category
      ? pickCategoryColor(categories, initial.category, availableCategories.map((c) => c.color))
      : "#64748B";

  const availableAssignees = collectPlanAssignees([task, ...allTasks], people, teams);
  const rawInitialAssignee = typeof task.assignee === "string" ? task.assignee : "";
  const trimmedInitialAssignee = rawInitialAssignee.trim();
  const matchedInitAssignee = availableAssignees.find(
    (a) => a.value === trimmedInitialAssignee || a.label.toLowerCase() === trimmedInitialAssignee.toLowerCase()
  );
  const initialAssigneeLabel = matchedInitAssignee && people?.length ? matchedInitAssignee.label : rawInitialAssignee;
  const initialAssigneeColor = matchedInitAssignee ? matchedInitAssignee.color : "#64748B";

  const statusOptions: Array<[string, string]> = WORKFLOW_STATUS_OPTIONS.map(({ id }) => [id, text(STATUS_LABELS[id])]);
  // The board's own statuses follow the built-ins, labelled and colored as the board defines them.
  const customStatusColors = new Map<string, string>();
  for (const opt of statusRegistry?.custom ?? []) {
    statusOptions.push([opt.id, opt.label]);
    customStatusColors.set(opt.id, opt.color);
  }
  if (!initial.status) statusOptions.unshift(["", text("none")]);
  const availablePlanTags = collectPlanTags({ tasks: [task, ...allTasks] }, allTags);
  const initialTags = normalizeTagsList(task.tags);
  let selectedTags = [...initialTags];
  const chevronSvgHtml =
    '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>';
  const durationText = (s: string, e: string) => {
    if (hasTimeComponent(s) || hasTimeComponent(e)) {
      const mins = taskDurationMinutes(s, e, Boolean(task.milestone));
      return formatDurationLabel(mins, "long");
    }
    // Same rule as the chart: flagged or same-day tasks are milestones (0 days).
    const days = taskDurationDays(s, e, Boolean(task.milestone) || diffDays(s, e) === 0);
    return text(days === 1 ? "oneDay" : "manyDays", { days: number.format(days) });
  };
  const previewTimeLabel = (timeVal: string): string => {
    if (!timeVal) return text("allDayOptional");
    const [hh, mm] = timeVal.split(":").map((n) => parseInt(n, 10));
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return "";
    return formatTimeOfDay(hh, mm, timeFormat, false);
  };

  container.innerHTML = `
    <!-- Pull handle for mobile bottom sheet -->
    <div class="jantt-sidebar-pull-handle" aria-hidden="true"></div>
    <!-- Header -->
    <div class="jantt-sidebar-header">
      <div class="jantt-sidebar-header-info">
        <div class="jantt-sidebar-tags">
          <span id="jantt-sidebar-header-cat" class="jantt-hover-category-pill" style="background: color-mix(in srgb, ${catColor} 12%, transparent); color: var(--jantt-text); border: 1px solid color-mix(in srgb, ${catColor} 31%, transparent);">
            <span class="jantt-hover-dot" style="background: ${catColor};"></span>
            <span class="jantt-sidebar-header-cat-text">${escapeHtml(catLabel)}</span>
          </span>
          <span class="jantt-hover-id-badge">#${escapeHtml(task.id)}</span>
          ${task.locked ? `<span class="jantt-hover-type-pill is-locked">${html("locked")}</span>` : ""}
          ${readOnly ? `<span class="jantt-hover-type-pill is-locked" style="background: rgba(245, 158, 11, 0.2); color: #f59e0b; border: 1px solid rgba(245, 158, 11, 0.4);">${html("readOnly")}</span>` : ""}
          ${task.urgent ? `<span class="jantt-hover-type-pill is-urgent">${html("urgent")}</span>` : ""}
          ${task.milestone ? `<span class="jantt-hover-type-pill is-milestone">${html("milestone")}</span>` : ""}
        </div>
        <h2 class="jantt-sidebar-title" id="${labelId("title")}">${escapeHtml(initial.label)}</h2>
      </div>
      <button type="button" class="jantt-sidebar-close-btn" title="${html("closeTitle")}" aria-label="${html("closeDetails")}" style="display: flex; align-items: center; justify-content: center;">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>

    <!-- Body Content -->
    <div class="jantt-sidebar-body">
      ${
        readOnly
          ? `<div style="margin-bottom: 14px; padding: 10px 12px; background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.3); border-radius: 8px; font-size: 11.5px; color: #f59e0b; display: flex; align-items: center; gap: 8px;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg><span>${html("readOnlyHint")}</span></div>`
          : ""
      }
      <!-- Title & Label Field -->
      <div class="jantt-form-group">
        <label class="jantt-form-label" id="${labelId("label-l")}">${html("name")}</label>
        <input type="text" id="jantt-sidebar-label" aria-labelledby="${labelId("label-l")}" class="jantt-input" value="${escapeHtml(initial.label)}" ${disabledIf(editLocked)} />
      </div>

      <!-- Category Selector (colored searchable + creatable combobox) -->
      <div class="jantt-form-group">
        <label class="jantt-form-label" id="${labelId("category-l")}">${html("category")}</label>
        <div class="jantt-color-combobox-wrap" id="jantt-sidebar-category-wrap">
          <div class="jantt-color-combobox ${initial.category ? "" : "is-neutral"} ${editLocked ? "is-disabled" : ""}" id="jantt-sidebar-category-box" style="--combo-accent: ${initialCategoryColor};">
            <span class="jantt-color-combobox-dot" aria-hidden="true"></span>
            <input
              type="text"
              id="jantt-sidebar-category"
              class="jantt-color-combobox-input"
              role="combobox"
              aria-labelledby="${labelId("category-l")}"
              aria-autocomplete="list"
              aria-expanded="false"
              aria-controls="${uid}-category-listbox"
              placeholder="${html("pickCategory")}"
              value="${escapeHtml(initialCategoryLabel)}"
              autocomplete="off"
              ${disabledIf(editLocked)}
            />
            ${!editLocked ? `<button type="button" class="jantt-color-combobox-chevron" id="jantt-sidebar-category-toggle" tabindex="-1" aria-label="${html("showCategories")}">${chevronSvgHtml}</button>` : ""}
          </div>
          ${!editLocked ? `<div class="jantt-field-dropdown" id="${uid}-category-listbox" role="listbox" aria-labelledby="${labelId("category-l")}" hidden></div>` : ""}
        </div>
      </div>

      <!-- Custom Task Color (Optional; overridden non-destructively by sheet Auto-Color settings) -->
      <div class="jantt-form-group" id="jantt-sidebar-color-group">
        <div class="jantt-sidebar-color-head">
          <label class="jantt-form-label" id="${labelId("color-l")}" style="margin: 0;">Custom Color <span class="jantt-sidebar-optional">(Optional)</span></label>
          <span class="jantt-sidebar-color-readout" id="jantt-sidebar-color-readout">${selectedTaskColor ? escapeHtml(selectedTaskColor) : "Default"}</span>
        </div>
        <div class="jantt-color-picker-row" role="group" aria-labelledby="${labelId("color-l")}">
          <button
            type="button"
            class="jantt-color-reset-chip ${selectedTaskColor ? "" : "is-active"}"
            id="jantt-sidebar-color-reset"
            title="Clear custom color and use worksheet default"
            aria-pressed="${!selectedTaskColor}"
            ${disabledIf(editLocked)}
          >
            <span class="jantt-color-swatch-dot" id="jantt-sidebar-color-cat-dot" style="background: ${initialCategoryColor};"></span>
            <span>Default</span>
          </button>
          <div class="jantt-color-swatches">
            ${TASK_COLOR_SWATCHES.map((swatch) => {
              const active = selectedTaskColor.toLowerCase() === swatch.hex.toLowerCase();
              return `<button type="button" class="jantt-color-swatch ${active ? "is-active" : ""}" data-task-color="${swatch.hex}" title="${escapeHtml(swatch.name)} (${swatch.hex})" aria-label="${escapeHtml(swatch.name)}" aria-pressed="${active}" style="--swatch: ${swatch.hex};" ${disabledIf(editLocked)}></button>`;
            }).join("")}
          </div>
          <label class="jantt-color-custom-btn" title="Pick custom color" ${editLocked ? 'aria-disabled="true"' : ""}>
            <input
              type="color"
              id="jantt-sidebar-color-input"
              aria-label="${html("customColor")}"
              value="${escapeHtml(toHexColorInputValue(selectedTaskColor || initialCategoryColor))}"
              ${disabledIf(editLocked)}
            />
            <span class="jantt-color-custom-icon" aria-hidden="true">+</span>
          </label>
          <input
            type="text"
            id="jantt-sidebar-color-hex"
            class="jantt-color-hex-input"
            aria-label="${html("customColorValue")}"
            placeholder="None"
            value="${escapeHtml(selectedTaskColor)}"
            ${disabledIf(editLocked)}
          />
        </div>
        ${
          isAutoColorActive(autoColor)
            ? `<div class="jantt-sidebar-autocolor-note" id="jantt-sidebar-autocolor-note">Overridden by worksheet setting (<strong>${escapeHtml(AUTO_COLOR_STRATEGIES.find((s) => s.id === normalizeAutoColorConfig(autoColor).strategy)?.label || String(autoColor?.strategy || ""))}</strong>) &mdash; your custom color is still saved and will show when turned off.</div>`
            : ""
        }
      </div>

      <!-- Tags Combobox (select existing or type a new tag) -->
      <div class="jantt-form-group">
        <label class="jantt-form-label" id="${labelId("tags-l")}">${html("tags")}</label>
        <div class="jantt-tag-combobox-wrap" id="jantt-sidebar-tags-wrap">
          <div class="jantt-tag-combobox ${readOnly ? "is-readonly" : ""}" id="jantt-sidebar-tags-box">
            <div class="jantt-tag-chips" id="jantt-sidebar-tag-chips"></div>
            ${
              !readOnly
                ? `<input type="text" id="jantt-sidebar-tags-input" class="jantt-tag-input" role="combobox" aria-labelledby="${labelId("tags-l")}" aria-autocomplete="list" aria-expanded="false" aria-controls="${uid}-tags-listbox" placeholder="${html("pickTag")}" autocomplete="off" />`
                : ""
            }
          </div>
          ${!readOnly ? `<div class="jantt-tag-dropdown" id="${uid}-tags-listbox" role="listbox" aria-labelledby="${labelId("tags-l")}" hidden></div>` : ""}
        </div>
      </div>

      <!-- Schedule Card (Start, End, Dynamic Duration) -->
      <div class="jantt-sidebar-card">
        <div class="jantt-form-grid-2">
          <div class="jantt-form-group">
            <label class="jantt-form-label" id="${labelId("start-l")}">${html("start")}</label>
            <div class="jantt-datetime-stack">
              <input type="date" id="jantt-sidebar-start" aria-labelledby="${labelId("start-l")}" class="jantt-input" value="${escapeHtml(startDateInit)}" ${disabledIf(editLocked)} />
              <div class="jantt-time-row">
                <input type="time" id="jantt-sidebar-start-time" aria-label="${html("startTime")}" step="60" class="jantt-input jantt-time-input" value="${escapeHtml(startTimeInit)}" ${disabledIf(editLocked)} />
                ${!editLocked && timeFormat === "12h" ? `<button type="button" class="jantt-time-ampm-pill" id="jantt-sidebar-start-ampm" title="${html("toggleAmPm")}">${startTimeInit && Number(startTimeInit.slice(0, 2)) >= 12 ? "PM" : "AM"}</button>` : ""}
                ${!editLocked ? `<button type="button" class="jantt-time-clear-btn" id="jantt-sidebar-start-clear" title="${html("clearTimeTitle")}" style="display: ${startTimeInit ? "inline-flex" : "none"};">${html("allDay")}</button>` : ""}
              </div>
              <div class="jantt-time-preview" id="jantt-sidebar-start-preview">${escapeHtml(previewTimeLabel(startTimeInit))}</div>
            </div>
          </div>
          <div class="jantt-form-group">
            <label class="jantt-form-label" id="${labelId("end-l")}">${html("end")}</label>
            <div class="jantt-datetime-stack">
              <input type="date" id="jantt-sidebar-end" aria-labelledby="${labelId("end-l")}" class="jantt-input" value="${escapeHtml(endDateInit)}" ${disabledIf(editLocked)} />
              <div class="jantt-time-row">
                <input type="time" id="jantt-sidebar-end-time" aria-label="${html("endTime")}" step="60" class="jantt-input jantt-time-input" value="${escapeHtml(endTimeInit)}" ${disabledIf(editLocked)} />
                ${!editLocked && timeFormat === "12h" ? `<button type="button" class="jantt-time-ampm-pill" id="jantt-sidebar-end-ampm" title="${html("toggleAmPm")}">${endTimeInit && Number(endTimeInit.slice(0, 2)) >= 12 ? "PM" : "AM"}</button>` : ""}
                ${!editLocked ? `<button type="button" class="jantt-time-clear-btn" id="jantt-sidebar-end-clear" title="${html("clearTimeTitle")}" style="display: ${endTimeInit ? "inline-flex" : "none"};">${html("allDay")}</button>` : ""}
              </div>
              <div class="jantt-time-preview" id="jantt-sidebar-end-preview">${escapeHtml(previewTimeLabel(endTimeInit))}</div>
            </div>
          </div>
        </div>
        <div class="jantt-sidebar-stat-footer">
          <span style="font-size: 11px; color: var(--jantt-text-muted);">${html("duration")}</span>
          <span id="jantt-sidebar-duration" style="font-family: var(--jantt-font-mono); font-weight: 700; color: var(--jantt-accent);">
            ${escapeHtml(durationText(task.start, task.end))}
          </span>
        </div>
      </div>

      <!-- Multi-Dependency Management Section -->
      <div class="jantt-form-group">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
          <label class="jantt-form-label" id="${labelId("deps-l")}" style="margin: 0;">${html("prerequisites")} (<span id="jantt-sidebar-dep-count">${number.format(depItems.length)}</span>)</label>
        </div>
        <div id="jantt-sidebar-deps-container" style="display: flex; flex-direction: column; gap: 8px;">
          <!-- Active Dependency Chips -->
          <div id="jantt-sidebar-dep-chips" style="display: flex; flex-wrap: wrap; gap: 6px;"></div>

          <!-- Add Dependency Dropdown -->
          ${
            !editLocked
              ? `
          <div style="display: flex; gap: 6px; align-items: center;">
            <select id="jantt-sidebar-add-dep-select" aria-labelledby="${labelId("deps-l")}" class="jantt-select" style="font-size: 12px;">
              <option value="">${html("addPrerequisite")}</option>
            </select>
          </div>
          `
              : ""
          }

          <!-- Timing Conflict Alert Area -->
          <div id="jantt-sidebar-dep-conflict-box" role="status" style="display: none;"></div>
        </div>
      </div>

      <!-- Assignee & Priority -->
      <div class="jantt-form-grid-2">
        <div class="jantt-form-group">
          <label class="jantt-form-label" id="${labelId("assignee-l")}">${html("assignee")}</label>
          <div class="jantt-color-combobox-wrap" id="jantt-sidebar-assignee-wrap">
            <div class="jantt-color-combobox ${trimmedInitialAssignee ? "" : "is-neutral"} ${editLocked ? "is-disabled" : ""}" id="jantt-sidebar-assignee-box" style="--combo-accent: ${initialAssigneeColor};">
              <span class="jantt-color-combobox-dot" aria-hidden="true"></span>
              <input
                type="text"
                id="jantt-sidebar-assignee"
                class="jantt-color-combobox-input"
                role="combobox"
                aria-labelledby="${labelId("assignee-l")}"
                aria-autocomplete="list"
                aria-expanded="false"
                aria-controls="${uid}-assignee-listbox"
                placeholder="${html("assigneeExample")}"
                value="${escapeHtml(initialAssigneeLabel)}"
                autocomplete="off"
                ${disabledIf(editLocked)}
              />
              ${!editLocked ? `<button type="button" class="jantt-color-combobox-chevron" id="jantt-sidebar-assignee-toggle" tabindex="-1" aria-label="${html("showAssignees")}">${chevronSvgHtml}</button>` : ""}
            </div>
            ${!editLocked ? `<div class="jantt-field-dropdown" id="${uid}-assignee-listbox" role="listbox" aria-labelledby="${labelId("assignee-l")}" hidden></div>` : ""}
          </div>
        </div>

        <div class="jantt-form-group">
          <label class="jantt-form-label" id="${labelId("priority-l")}">${html("priority")}</label>
          <div class="jantt-status-picker" id="jantt-sidebar-priority-picker">
            <button
              type="button"
              id="jantt-sidebar-priority"
              class="jantt-status-trigger"
              data-priority="${escapeHtml(initial.priority)}"
              aria-haspopup="listbox"
              aria-expanded="false"
              aria-labelledby="${labelId("priority-l")}"
              ${disabledIf(editLocked)}
            >
              <span class="jantt-status-dot" aria-hidden="true"></span>
              <span class="jantt-status-text"></span>
              <svg class="jantt-status-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
            </button>
            <div class="jantt-status-menu" id="${uid}-priority-listbox" role="listbox" aria-labelledby="${labelId("priority-l")}" hidden></div>
          </div>
        </div>
      </div>

      <!-- WBS & Estimated Cost -->
      <div class="jantt-form-grid-2">
        <div class="jantt-form-group">
          <label class="jantt-form-label" id="${labelId("wbs-l")}">${html("wbs")}</label>
          <input type="text" id="jantt-sidebar-wbs" aria-labelledby="${labelId("wbs-l")}" class="jantt-input" placeholder="${html("wbsExample")}" value="${escapeHtml(task.wbs || "")}" ${disabledIf(editLocked)} />
        </div>

        <div class="jantt-form-group">
          <label class="jantt-form-label" id="${labelId("cost-l")}">${html("cost")}</label>
          <input type="number" id="jantt-sidebar-cost" aria-labelledby="${labelId("cost-l")}" class="jantt-input" placeholder="0" value="${escapeHtml(initial.cost)}" ${disabledIf(editLocked)} />
        </div>
      </div>

      <!-- Status & Progress -->
      <div class="jantt-form-grid-2">
        <div class="jantt-form-group">
          <label class="jantt-form-label" id="${labelId("status-l")}">${html("status")}</label>
          <div class="jantt-status-picker" id="jantt-sidebar-status-picker">
            <button
              type="button"
              id="jantt-sidebar-status"
              class="jantt-status-trigger"
              data-status="${escapeHtml(initial.status)}"
              aria-haspopup="listbox"
              aria-expanded="false"
              aria-labelledby="${labelId("status-l")}"
              ${disabledIf(readOnly)}
            >
              <span class="jantt-status-dot" aria-hidden="true"></span>
              <span class="jantt-status-text"></span>
              <svg class="jantt-status-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
            </button>
            <div class="jantt-status-menu" id="${uid}-status-listbox" role="listbox" aria-labelledby="${labelId("status-l")}" hidden></div>
          </div>
          <div class="jantt-status-resolved" id="jantt-sidebar-status-resolved" aria-live="polite" style="margin-top: 4px; font-size: 11px; color: var(--jantt-text-muted);" hidden></div>
        </div>

        <div class="jantt-form-group">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
            <label class="jantt-form-label" id="${labelId("progress-l")}" style="margin: 0;">${html("progress")}</label>
            <span id="jantt-sidebar-prog-val" style="font-family: var(--jantt-font-mono); font-size: 11px; font-weight: 700; color: var(--jantt-accent);">${initial.progress}%</span>
          </div>
          <input type="range" id="jantt-sidebar-prog-input" aria-labelledby="${labelId("progress-l")}" min="0" max="100" value="${initial.progress}" class="jantt-slider" ${disabledIf(readOnly)} />
        </div>
      </div>

      <!-- Notes Field -->
      <div class="jantt-form-group">
        <label class="jantt-form-label" id="${labelId("notes-l")}">${html("notes")}</label>
        <textarea id="jantt-sidebar-notes" aria-labelledby="${labelId("notes-l")}" class="jantt-textarea" rows="3" placeholder="${html("notesPlaceholder")}" ${disabledIf(readOnly)}>${escapeHtml(task.notes || "")}</textarea>
      </div>

      <!-- Custom Fields Bag -->
      <div class="jantt-form-group" id="jantt-sidebar-fields-group">
        <label class="jantt-form-label">${html("attributes")}</label>
        <div id="jantt-sidebar-fields" class="jantt-sidebar-fields-container"></div>
        ${!editLocked ? `<div class="jantt-field-dropdown" id="${uid}-fields-listbox" role="listbox" aria-label="${html("attributeOptions")}" hidden></div>` : ""}
      </div>

      ${
        showTaskNotesSection
          ? `<!-- Linked Task Notes Section -->
      <div class="jantt-sidebar-notes-card" id="jantt-sidebar-task-notes">
        <div class="jantt-sidebar-notes-head">
          <span class="jantt-form-label" style="margin: 0; display: inline-flex; align-items: center; gap: 6px;">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z"/><path d="M15 3v4a2 2 0 0 0 2 2h4"/></svg>
            ${html("taskNotes")}
          </span>
          <span class="jantt-sidebar-notes-count" id="jantt-sidebar-task-notes-count">${linkedNotes.length}</span>
        </div>
        ${taskNotePreviewHtml}
        <div class="jantt-sidebar-notes-actions">
          ${
            onAddNote
              ? `<button type="button" id="jantt-sidebar-add-note" class="jantt-sidebar-add-note-btn">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                  <span>${html("addNote")}</span>
                </button>`
              : ""
          }
          ${
            onOpenTaskNotes && linkedNotes.length > 0
              ? `<button type="button" id="jantt-sidebar-manage-notes" class="jantt-btn jantt-btn-secondary" style="font-size: 11.5px; padding: 6px 10px;">
                  ${html("manageNotes", { count: number.format(linkedNotes.length) })}
                </button>`
              : ""
          }
        </div>
      </div>`
          : ""
      }
    </div>

    <!-- Footer Actions -->
    <div class="jantt-sidebar-footer" style="flex-wrap: wrap;">
      <div id="jantt-sidebar-unsaved" role="alert" style="display: none; width: 100%; margin-bottom: 8px; font-size: 11.5px; color: #f59e0b; align-items: center; gap: 8px;"></div>
      ${
        onDelete && !editLocked
          ? `<button type="button" class="jantt-btn jantt-btn-danger" id="jantt-sidebar-delete">${html("deleteTask")}</button>`
          : ""
      }
      <div style="display: flex; gap: 8px; margin-left: auto;">
        <button type="button" class="jantt-btn jantt-btn-secondary" id="jantt-sidebar-cancel">${html(readOnly ? "close" : "cancel")}</button>
        ${
          !readOnly
            ? `<button type="button" class="jantt-btn jantt-btn-primary" id="jantt-sidebar-save">${html("save")}</button>`
            : ""
        }
      </div>
    </div>
  `;

  const q = <T extends Element>(selector: string) => container.querySelector<T>(selector);

  // Bind close and cancel handlers (explicit actions always discard)
  q(".jantt-sidebar-close-btn")?.addEventListener("click", () => props.onDismiss());
  q("#jantt-sidebar-cancel")?.addEventListener("click", () => onClose());

  const labelInput = q<HTMLInputElement>("#jantt-sidebar-label");
  const headerCatPill = q<HTMLElement>("#jantt-sidebar-header-cat");
  const categoryWrap = q<HTMLElement>("#jantt-sidebar-category-wrap");
  const categoryBox = q<HTMLElement>("#jantt-sidebar-category-box");
  const categoryInput = q<HTMLInputElement>("#jantt-sidebar-category");
  const categoryToggle = q<HTMLButtonElement>("#jantt-sidebar-category-toggle");
  const categoryDropdown = q<HTMLElement>(`#${uid}-category-listbox`);
  const colorResetBtn = q<HTMLButtonElement>("#jantt-sidebar-color-reset");
  const colorCatDot = q<HTMLElement>("#jantt-sidebar-color-cat-dot");
  const colorReadout = q<HTMLElement>("#jantt-sidebar-color-readout");
  const colorInput = q<HTMLInputElement>("#jantt-sidebar-color-input");
  const colorHexInput = q<HTMLInputElement>("#jantt-sidebar-color-hex");
  const colorSwatchBtns = Array.from(container.querySelectorAll<HTMLButtonElement>("[data-task-color]"));
  const startInput = q<HTMLInputElement>("#jantt-sidebar-start");
  const startTimeInput = q<HTMLInputElement>("#jantt-sidebar-start-time");
  const startAmpmBtn = q<HTMLButtonElement>("#jantt-sidebar-start-ampm");
  const startClearBtn = q<HTMLButtonElement>("#jantt-sidebar-start-clear");
  const startPreviewEl = q<HTMLElement>("#jantt-sidebar-start-preview");
  const endInput = q<HTMLInputElement>("#jantt-sidebar-end");
  const endTimeInput = q<HTMLInputElement>("#jantt-sidebar-end-time");
  const endAmpmBtn = q<HTMLButtonElement>("#jantt-sidebar-end-ampm");
  const endClearBtn = q<HTMLButtonElement>("#jantt-sidebar-end-clear");
  const endPreviewEl = q<HTMLElement>("#jantt-sidebar-end-preview");
  const currentStartValue = () => combineDateTime(startInput?.value || "", startTimeInput?.value || "");
  const currentEndValue = () => combineDateTime(endInput?.value || "", endTimeInput?.value || "");
  const durLabel = q<HTMLElement>("#jantt-sidebar-duration");
  const conflictBox = q<HTMLElement>("#jantt-sidebar-dep-conflict-box");
  const chipsContainer = q<HTMLElement>("#jantt-sidebar-dep-chips");
  const depCount = q<HTMLElement>("#jantt-sidebar-dep-count");
  const addSelect = q<HTMLSelectElement>("#jantt-sidebar-add-dep-select");
  const assigneeWrap = q<HTMLElement>("#jantt-sidebar-assignee-wrap");
  const assigneeBox = q<HTMLElement>("#jantt-sidebar-assignee-box");
  const assigneeInput = q<HTMLInputElement>("#jantt-sidebar-assignee");
  const assigneeToggle = q<HTMLButtonElement>("#jantt-sidebar-assignee-toggle");
  const assigneeDropdown = q<HTMLElement>(`#${uid}-assignee-listbox`);
  const priorityTrigger = q<HTMLButtonElement>("#jantt-sidebar-priority");
  const priorityMenu = q<HTMLElement>(`#${uid}-priority-listbox`);
  const priorityPicker = q<HTMLElement>("#jantt-sidebar-priority-picker");
  const wbsInput = q<HTMLInputElement>("#jantt-sidebar-wbs");
  const costInput = q<HTMLInputElement>("#jantt-sidebar-cost");
  const statusTrigger = q<HTMLButtonElement>("#jantt-sidebar-status");
  const statusMenu = q<HTMLElement>(`#${uid}-status-listbox`);
  const statusPicker = q<HTMLElement>("#jantt-sidebar-status-picker");
  const tagsWrap = q<HTMLElement>("#jantt-sidebar-tags-wrap");
  const tagsBox = q<HTMLElement>("#jantt-sidebar-tags-box");
  const tagChipsContainer = q<HTMLElement>("#jantt-sidebar-tag-chips");
  const tagsInput = q<HTMLInputElement>("#jantt-sidebar-tags-input");
  const tagsDropdown = q<HTMLElement>(`#${uid}-tags-listbox`);
  const fieldsContainer = q<HTMLElement>("#jantt-sidebar-fields");
  const fieldsDropdown = q<HTMLElement>(`#${uid}-fields-listbox`);
  const sidebarBody = q<HTMLElement>(".jantt-sidebar-body");
  const progInput = q<HTMLInputElement>("#jantt-sidebar-prog-input");
  const progVal = q<HTMLElement>("#jantt-sidebar-prog-val");
  const notesInput = q<HTMLTextAreaElement>("#jantt-sidebar-notes");
  const initialNotesValue = (typeof task.notes === "string" ? task.notes : "").replace(/\r\n?/g, "\n");
  if (notesInput && notesInput.value !== initialNotesValue) {
    notesInput.value = initialNotesValue;
  }
  const unsavedNotice = q<HTMLElement>("#jantt-sidebar-unsaved");

  const currentDependsOn = (): Task["dependsOn"] =>
    depItems.length === 0 ? null : depItems.length === 1 ? depItems[0] : [...depItems];

  const resolveProbe = (tasks: Task[]) => resolveSchedule(tasks, { ...scheduleOptions, autoCascade: true });

  const renderDeps = () => {
    if (depCount) depCount.textContent = number.format(depItems.length);

    if (chipsContainer) {
      if (depItems.length === 0) {
        chipsContainer.innerHTML =
          `<span style="font-size: 12px; color: var(--jantt-text-muted); font-style: italic;">${html("independent")}</span>`;
      } else {
        chipsContainer.innerHTML = depItems
          .map((item, index) => {
            const depId = parseDependencyRelation(item, knownIds)?.id ?? "";
            const prereq = taskById.get(depId);
            const pLabel = prereq ? prereq.label || prereq.name || prereq.id : depId;
            const kind = formatDependencyKind(item, knownIds);
            return `
            <span class="jantt-badge" style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; font-size: 11.5px; background: var(--jantt-surface-solid); border: 1px solid var(--jantt-border);">
              <span>${escapeHtml(pLabel)} (#${escapeHtml(depId)})</span>
              ${kind ? `<span style="font-family: var(--jantt-font-mono); font-size: 10.5px; color: var(--jantt-accent);" title="${html("dependencyKind")}">${escapeHtml(kind)}</span>` : ""}
              ${
                !editLocked
                  ? `<button type="button" data-remove-dep-index="${index}" aria-label="${html("removeDependencyOn", { task: pLabel })}" style="background: none; border: none; color: var(--jantt-text-dim); cursor: pointer; padding: 0; display: inline-flex; align-items: center; justify-content: center;" title="${html("removeDependency")}"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></button>`
                  : ""
              }
            </span>
          `;
          })
          .join("");

        chipsContainer.querySelectorAll<HTMLButtonElement>("[data-remove-dep-index]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const index = Number(btn.dataset.removeDepIndex);
            depItems = depItems.filter((_, i) => i !== index);
            depsDirty = true;
            renderDeps();
          });
        });
      }
    }

    // Refresh add dropdown options: never offer the task itself, current prerequisites or any task
    // that already depends on this one (which would create a cycle).
    if (addSelect) {
      const linked = new Set(depItems.map((item) => parseDependencyRelation(item, knownIds)?.id));
      const available = liveTasks.filter((t) => t.id !== task.id && !linked.has(t.id) && !successors.has(t.id));
      addSelect.innerHTML =
        `<option value="">${html("addPrerequisite")}</option>` +
        available
          .map((t) => {
            const tLabel = escapeHtml(t.label || t.name || t.id);
            return `<option value="${escapeHtml(t.id)}">${tLabel} (#${escapeHtml(t.id)}) [${html("ends", { date: t.end })}]</option>`;
          })
          .join("");
    }

    renderConflicts();
  };

  // Flags a start date/time earlier than the scheduler allows, using the scheduler's own rules.
  const renderConflicts = () => {
    if (!conflictBox || !startInput || !endInput) return;
    const curStart = currentStartValue();
    const curEnd = currentEndValue() || curStart;
    const allowed =
      curStart && depItems.length > 0
        ? constrainedStart(
            { ...task, start: curStart, end: curEnd, dependsOn: currentDependsOn() },
            (id) => taskById.get(id),
            resolveProbe,
            knownIds
          )
        : curStart;

    if (!curStart || toEpochMinutes(allowed) <= toEpochMinutes(curStart)) {
      conflictBox.style.display = "none";
      conflictBox.innerHTML = "";
      return;
    }

    const allowedHuman = formatHumanDate(allowed, true, timeFormat);
    const curStartHuman = formatHumanDate(curStart, true, timeFormat);
    conflictBox.style.display = "block";
    conflictBox.innerHTML = `
      <div style="background: rgba(244, 63, 94, 0.12); border-left: 3px solid #F43F5E; padding: 8px 12px; border-radius: 6px; font-size: 11.5px; margin-top: 4px;">
        <div style="color: #F43F5E; font-weight: 600; margin-bottom: 4px; display: flex; align-items: center; gap: 6px;">
          <span style="display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: #F43F5E;"></span>
          ${html("conflict")}
        </div>
        <div style="color: var(--jantt-text-muted);">
          ${html("conflictDetail", { start: curStartHuman, allowed: allowedHuman })}
        </div>
        ${
          !editLocked
            ? `<button type="button" id="jantt-sidebar-align-btn" class="jantt-btn jantt-btn-secondary" style="padding: 3px 8px; font-size: 11px; margin-top: 6px;">${html("alignStart", { date: allowed })}</button>`
            : ""
        }
      </div>
    `;

    conflictBox.querySelector("#jantt-sidebar-align-btn")?.addEventListener("click", () => {
      const oldSpanMin = Math.max(toEpochMinutes(curEnd) - toEpochMinutes(curStart), 0);
      startInput.value = getDatePart(allowed);
      if (startTimeInput) startTimeInput.value = getTimePart(allowed);
      const nextEndIso = hasTimeComponent(allowed) || hasTimeComponent(curEnd)
        ? addMinutes(allowed, taskDurationMinutes(curStart, curEnd, Boolean(task.milestone)))
        : addDays(allowed, Math.max(diffDays(curStart, curEnd), 0));
      endInput.value = getDatePart(nextEndIso);
      if (endTimeInput) endTimeInput.value = getTimePart(nextEndIso);
      void oldSpanMin;
      syncTimeUi();
      updateDuration();
    });
  };

  addSelect?.addEventListener("change", () => {
    const val = addSelect.value;
    if (val && taskById.has(val) && !successors.has(val)) {
      depItems = [...depItems, dependencyItemFor(val)];
      depsDirty = true;
      renderDeps();
    }
  });

  const syncTimeUi = () => {
    const st = startTimeInput?.value || "";
    const et = endTimeInput?.value || "";
    if (startPreviewEl) startPreviewEl.textContent = previewTimeLabel(st);
    if (endPreviewEl) endPreviewEl.textContent = previewTimeLabel(et);
    if (startClearBtn) startClearBtn.style.display = st ? "inline-flex" : "none";
    if (endClearBtn) endClearBtn.style.display = et ? "inline-flex" : "none";
    if (startAmpmBtn) startAmpmBtn.textContent = st && Number(st.slice(0, 2)) >= 12 ? "PM" : "AM";
    if (endAmpmBtn) endAmpmBtn.textContent = et && Number(et.slice(0, 2)) >= 12 ? "PM" : "AM";
  };

  const updateDuration = () => {
    const sVal = currentStartValue();
    const eVal = currentEndValue();
    if (durLabel && sVal && eVal) {
      durLabel.textContent = durationText(sVal, eVal);
    }
    syncTimeUi();
    renderConflicts();
  };

  const clampEndAfterStart = () => {
    const sVal = currentStartValue();
    const eVal = currentEndValue();
    if (sVal && eVal && toEpochMinutes(sVal) > toEpochMinutes(eVal)) {
      if (endInput) endInput.value = startInput?.value || "";
      if (endTimeInput) endTimeInput.value = startTimeInput?.value || "";
    }
    updateDuration();
  };

  const clampStartBeforeEnd = () => {
    const sVal = currentStartValue();
    const eVal = currentEndValue();
    if (sVal && eVal && toEpochMinutes(sVal) > toEpochMinutes(eVal)) {
      if (startInput) startInput.value = endInput?.value || "";
      if (startTimeInput) startTimeInput.value = endTimeInput?.value || "";
    }
    updateDuration();
  };

  const flipAmPm = (input: HTMLInputElement | null, onAfter: () => void) => {
    if (!input) return;
    const raw = input.value || "09:00";
    const [hStr, mStr] = raw.split(":");
    const nextH = ((parseInt(hStr, 10) || 0) + 12) % 24;
    input.value = `${String(nextH).padStart(2, "0")}:${(mStr || "00").padStart(2, "0")}`;
    onAfter();
  };

  startInput?.addEventListener("change", clampEndAfterStart);
  startTimeInput?.addEventListener("change", clampEndAfterStart);
  startTimeInput?.addEventListener("input", syncTimeUi);
  startAmpmBtn?.addEventListener("click", () => flipAmPm(startTimeInput, clampEndAfterStart));
  startClearBtn?.addEventListener("click", () => {
    if (startTimeInput) startTimeInput.value = "";
    clampEndAfterStart();
  });

  endInput?.addEventListener("change", clampStartBeforeEnd);
  endTimeInput?.addEventListener("change", clampStartBeforeEnd);
  endTimeInput?.addEventListener("input", syncTimeUi);
  endAmpmBtn?.addEventListener("click", () => flipAmPm(endTimeInput, clampStartBeforeEnd));
  endClearBtn?.addEventListener("click", () => {
    if (endTimeInput) endTimeInput.value = "";
    clampStartBeforeEnd();
  });

  renderDeps();

  const cleanupTasks: Array<() => void> = [];
  const positionFloatingMenu = (anchor: HTMLElement, menu: HTMLElement, minWidthPx = 150) => {
    const rect = anchor.getBoundingClientRect();
    const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
    const vh = typeof window !== "undefined" ? window.innerHeight : 800;
    const width = Math.max(rect.width, minWidthPx);
    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp = spaceBelow < 150 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(220, openUp ? spaceAbove : spaceBelow));

    menu.style.position = "fixed";
    menu.style.top = "0px";
    menu.style.bottom = "auto";
    menu.style.left = "0px";
    menu.style.width = `${width}px`;
    menu.style.maxHeight = `${maxHeight}px`;

    // Account for containing blocks created by backdrop-filter / transform on the drawer.
    const origin = menu.getBoundingClientRect();
    const targetLeft = Math.max(8, Math.min(rect.left, vw - width - 8));
    const renderedHeight = Math.min(maxHeight, menu.offsetHeight || menu.scrollHeight || maxHeight);
    const targetTop = openUp ? Math.max(8, rect.top - renderedHeight - 4) : rect.bottom + 4;
    menu.style.left = `${targetLeft - origin.left}px`;
    menu.style.top = `${targetTop - origin.top}px`;
  };

  // Tags combobox: click shows all existing tags, typing filters them, leaving text commits as a new tag.
  let tagsOpen = false;
  let tagHighlightIndex = -1;
  const allRenderedTags = () => collectPlanTags({ tasks: [{ ...task, tags: selectedTags }, ...allTasks] }, availablePlanTags);

  const renderTagChips = () => {
    if (!tagChipsContainer) return;
    if (selectedTags.length === 0 && readOnly) {
      tagChipsContainer.innerHTML = '<span class="jantt-tag-empty-inline">No tags</span>';
      return;
    }
    tagChipsContainer.innerHTML = selectedTags
      .map(
        (tag, index) => `
        <span class="jantt-tag-chip">
          <span class="jantt-tag-chip-label">#${escapeHtml(tag)}</span>
          ${
            !readOnly
              ? `<button type="button" class="jantt-tag-chip-remove" data-remove-tag-index="${index}" aria-label="Remove tag ${escapeHtml(tag)}" title="Remove tag"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></button>`
              : ""
          }
        </span>`
      )
      .join("");

    tagChipsContainer.querySelectorAll<HTMLButtonElement>("[data-remove-tag-index]").forEach((btn) => {
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const idx = Number(btn.dataset.removeTagIndex);
        selectedTags = selectedTags.filter((_, i) => i !== idx);
        renderTagChips();
        if (tagsOpen) renderTagDropdown();
        tagsInput?.focus();
      });
    });
  };

  const addTagValue = (rawValue: string) => {
    const resolved = resolveTagToAdd(rawValue, allRenderedTags());
    if (!resolved) return;
    if (!selectedTags.some((t) => t.toLowerCase() === resolved.toLowerCase())) {
      selectedTags = [...selectedTags, resolved];
      renderTagChips();
    }
    if (tagsInput) tagsInput.value = "";
    tagHighlightIndex = -1;
    if (tagsOpen) renderTagDropdown();
  };

  const renderTagDropdown = () => {
    if (!tagsDropdown || !tagsInput) return;
    const { matches, canCreate, draftTag } = filterTagSuggestions(allRenderedTags(), selectedTags, tagsInput.value);
    const items: Array<{ type: "existing" | "create"; value: string }> = [
      ...matches.map((tag) => ({ type: "existing" as const, value: tag })),
      ...(canCreate ? [{ type: "create" as const, value: draftTag }] : [])
    ];
    if (tagHighlightIndex >= items.length) tagHighlightIndex = items.length - 1;

    if (items.length === 0) {
      const msg = allRenderedTags().length === 0
        ? "No existing tags yet — type to add one"
        : "All existing tags are already added — type a new tag";
      tagsDropdown.innerHTML = `<div class="jantt-tag-empty">${escapeHtml(msg)}</div>`;
    } else {
      tagsDropdown.innerHTML = items
        .map((item, idx) => {
          const isActive = idx === tagHighlightIndex;
          const optionId = `${uid}-tag-opt-${idx}`;
          if (item.type === "create") {
            return `<button type="button" id="${optionId}" role="option" aria-selected="${isActive ? "true" : "false"}" class="jantt-tag-option is-create ${isActive ? "is-highlighted" : ""}" data-tag-pick="${escapeHtml(item.value)}"><span class="jantt-tag-create-badge">+ New tag</span><span class="jantt-tag-option-label">${escapeHtml(item.value)}</span></button>`;
          }
          return `<button type="button" id="${optionId}" role="option" aria-selected="${isActive ? "true" : "false"}" class="jantt-tag-option ${isActive ? "is-highlighted" : ""}" data-tag-pick="${escapeHtml(item.value)}"><span class="jantt-tag-hash" aria-hidden="true">#</span><span class="jantt-tag-option-label">${escapeHtml(item.value)}</span></button>`;
        })
        .join("");

      tagsDropdown.querySelectorAll<HTMLButtonElement>("[data-tag-pick]").forEach((optBtn, idx) => {
        optBtn.addEventListener("mousedown", (e) => e.preventDefault());
        optBtn.addEventListener("mouseenter", () => {
          tagHighlightIndex = idx;
          tagsDropdown.querySelectorAll(".jantt-tag-option").forEach((el, i) => {
            el.classList.toggle("is-highlighted", i === idx);
            el.setAttribute("aria-selected", i === idx ? "true" : "false");
          });
        });
        optBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          addTagValue(optBtn.dataset.tagPick || "");
          tagsInput?.focus();
        });
      });
    }

    const activeOpt = tagHighlightIndex >= 0 ? tagsDropdown.querySelector(`#${uid}-tag-opt-${tagHighlightIndex}`) : null;
    if (activeOpt) tagsInput.setAttribute("aria-activedescendant", activeOpt.id);
    else tagsInput.removeAttribute("aria-activedescendant");

    if (tagsBox) positionFloatingMenu(tagsBox, tagsDropdown, 220);
  };

  // Registry for cross-closing and repositioning every floating dropdown/combobox in the sidebar.
  type PickerId = "category" | "tags" | "assignee" | "priority" | "status" | "fields";
  const closeHooks: Partial<Record<PickerId, () => void>> = {};
  const repositionHooks: Array<() => void> = [];
  const pointerDownHooks: Array<(target: Node | null) => void> = [];
  const closeAllMenusExcept = (keep?: PickerId) => {
    (Object.keys(closeHooks) as PickerId[]).forEach((id) => {
      if (id !== keep) closeHooks[id]?.();
    });
  };

  const openTagsDropdown = () => {
    if (readOnly || !tagsDropdown || !tagsInput) return;
    closeAllMenusExcept("tags");
    tagsOpen = true;
    tagsDropdown.hidden = false;
    tagsInput.setAttribute("aria-expanded", "true");
    renderTagDropdown();
  };

  const closeTagsDropdown = (commitDraft = false) => {
    if (commitDraft && tagsInput && tagsInput.value.trim()) {
      const next = commitPendingTagInput(selectedTags, tagsInput.value, allRenderedTags());
      if (!areTagListsEqual(next, selectedTags)) {
        selectedTags = next;
        renderTagChips();
      }
      tagsInput.value = "";
    }
    tagsOpen = false;
    tagHighlightIndex = -1;
    if (tagsDropdown) tagsDropdown.hidden = true;
    if (tagsInput) {
      tagsInput.setAttribute("aria-expanded", "false");
      tagsInput.removeAttribute("aria-activedescendant");
    }
  };

  renderTagChips();
  if (!readOnly && tagsInput && tagsBox) {
    tagsBox.addEventListener("click", () => {
      tagsInput.focus();
      openTagsDropdown();
    });
    tagsInput.addEventListener("focus", () => openTagsDropdown());
    tagsInput.addEventListener("input", () => {
      tagHighlightIndex = -1;
      if (!tagsOpen) openTagsDropdown();
      else renderTagDropdown();
    });
    tagsInput.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!tagsOpen) openTagsDropdown();
        const opts = tagsDropdown?.querySelectorAll<HTMLButtonElement>("[data-tag-pick]") ?? [];
        if (opts.length === 0) return;
        if (e.key === "ArrowDown") tagHighlightIndex = tagHighlightIndex < opts.length - 1 ? tagHighlightIndex + 1 : 0;
        else tagHighlightIndex = tagHighlightIndex > 0 ? tagHighlightIndex - 1 : opts.length - 1;
        renderTagDropdown();
        tagsDropdown?.querySelector(".is-highlighted")?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter" || e.key === ",") {
        if (tagsInput.value.trim() || tagHighlightIndex >= 0) {
          e.preventDefault();
          e.stopPropagation();
          const highlighted = tagHighlightIndex >= 0
            ? tagsDropdown?.querySelectorAll<HTMLButtonElement>("[data-tag-pick]")[tagHighlightIndex]
            : null;
          if (highlighted) {
            addTagValue(highlighted.dataset.tagPick || "");
          } else {
            const next = commitPendingTagInput(selectedTags, tagsInput.value, allRenderedTags());
            if (!areTagListsEqual(next, selectedTags)) {
              selectedTags = next;
              renderTagChips();
            }
            tagsInput.value = "";
            tagHighlightIndex = -1;
            if (tagsOpen) renderTagDropdown();
          }
        }
      } else if (e.key === "Backspace" && !tagsInput.value && selectedTags.length > 0) {
        selectedTags = selectedTags.slice(0, -1);
        renderTagChips();
        if (tagsOpen) renderTagDropdown();
      } else if (e.key === "Escape" && tagsOpen) {
        e.preventDefault();
        e.stopPropagation();
        closeTagsDropdown(false);
      }
    });
    tagsWrap?.addEventListener("focusout", (e) => {
      const nextFocus = e.relatedTarget as Node | null;
      if (nextFocus && tagsWrap.contains(nextFocus)) return;
      closeTagsDropdown(true);
    });
  }
  closeHooks.tags = () => closeTagsDropdown(true);
  if (tagsWrap && tagsBox && tagsDropdown) {
    pointerDownHooks.push((target) => {
      if (tagsOpen && target && !tagsWrap.contains(target)) closeTagsDropdown(true);
    });
    repositionHooks.push(() => {
      if (tagsOpen) positionFloatingMenu(tagsBox, tagsDropdown, 220);
    });
  }

  // Shared colored select picker controller (Status + Priority triggers and option menus).
  interface ColoredSelectEntry {
    value: string;
    label: string;
    color: string;
  }

  function bindColoredSelectPicker(config: {
    id: PickerId;
    picker: HTMLElement | null;
    trigger: HTMLButtonElement | null;
    menu: HTMLElement | null;
    entries: readonly ColoredSelectEntry[];
    initialValue: string;
    dataAttr: string;
    disabled: boolean;
    onSelectValue?: (next: string) => void;
  }) {
    const { id, picker, trigger, menu, entries, initialValue, dataAttr, disabled, onSelectValue } = config;
    const byValue = new Map(entries.map((e) => [e.value, e]));
    let value = initialValue;
    let open = false;
    let highlightIndex = -1;

    const updateTriggerUi = () => {
      if (!trigger) return;
      const meta = byValue.get(value) ?? entries[0];
      trigger.setAttribute(`data-${dataAttr}`, value);
      trigger.style.setProperty("--status-accent", meta?.color || "#64748B");
      const textEl = trigger.querySelector<HTMLElement>(".jantt-status-text");
      if (textEl) textEl.textContent = meta?.label ?? value;
    };

    const close = (returnFocus = false) => {
      open = false;
      highlightIndex = -1;
      if (menu) menu.hidden = true;
      trigger?.setAttribute("aria-expanded", "false");
      if (returnFocus) trigger?.focus();
    };

    const select = (nextValue: string) => {
      value = nextValue;
      updateTriggerUi();
      close(true);
      onSelectValue?.(nextValue);
    };

    const renderMenu = () => {
      if (!menu) return;
      menu.innerHTML = entries
        .map((entry, idx) => {
          const isSelected = entry.value === value;
          const isHighlighted = idx === highlightIndex;
          return `<button type="button" role="option" aria-selected="${isSelected ? "true" : "false"}" class="jantt-status-option ${isSelected ? "is-selected" : ""} ${isHighlighted ? "is-highlighted" : ""}" data-${dataAttr}-opt="${escapeHtml(entry.value)}" style="--status-accent: ${entry.color};">
            <span class="jantt-status-dot" aria-hidden="true"></span>
            <span class="jantt-status-opt-label">${escapeHtml(entry.label)}</span>
            ${isSelected ? '<svg class="jantt-status-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>' : ""}
          </button>`;
        })
        .join("");

      menu.querySelectorAll<HTMLButtonElement>(`[data-${dataAttr}-opt]`).forEach((btn, idx) => {
        btn.addEventListener("mousedown", (e) => e.preventDefault());
        btn.addEventListener("mouseenter", () => {
          highlightIndex = idx;
          menu.querySelectorAll(".jantt-status-option").forEach((el, i) => {
            el.classList.toggle("is-highlighted", i === idx);
          });
        });
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          select(btn.getAttribute(`data-${dataAttr}-opt`) ?? "");
        });
      });

      if (trigger) positionFloatingMenu(trigger, menu, 170);
    };

    const openMenu = () => {
      if (disabled || !menu || !trigger) return;
      closeAllMenusExcept(id);
      open = true;
      highlightIndex = Math.max(0, entries.findIndex((e) => e.value === value));
      menu.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      renderMenu();
    };

    updateTriggerUi();
    if (!disabled && trigger && picker) {
      trigger.addEventListener("click", (e) => {
        e.stopPropagation();
        if (open) close(false);
        else openMenu();
      });
      picker.addEventListener("keydown", (e) => {
        if ((e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") && !open) {
          e.preventDefault();
          e.stopPropagation();
          openMenu();
          return;
        }
        if (!open) return;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          highlightIndex = (highlightIndex + 1) % entries.length;
          renderMenu();
          menu?.querySelector(".is-highlighted")?.scrollIntoView({ block: "nearest" });
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          highlightIndex = (highlightIndex - 1 + entries.length) % entries.length;
          renderMenu();
          menu?.querySelector(".is-highlighted")?.scrollIntoView({ block: "nearest" });
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          const picked = entries[highlightIndex];
          if (picked) select(picked.value);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close(true);
        }
      });
    }

    closeHooks[id] = () => close(false);
    pointerDownHooks.push((target) => {
      if (open && target && !picker?.contains(target)) close(false);
    });
    repositionHooks.push(() => {
      if (open && trigger && menu) positionFloatingMenu(trigger, menu, 170);
    });

    return {
      getValue: () => value,
      setValue: (nextValue: string) => {
        if (!byValue.has(nextValue)) return;
        value = nextValue;
        updateTriggerUi();
        if (open) renderMenu();
      }
    };
  }

  // Shared colored searchable & creatable single-value combobox (Category + Assignee).
  interface SearchableComboItem {
    kind: "existing" | "create" | "clear";
    value: string;
    label: string;
    color?: string;
    hint?: string;
    selected?: boolean;
  }

  function bindSearchableCombobox(config: {
    id: PickerId;
    wrap: HTMLElement | null;
    box: HTMLElement | null;
    input: HTMLInputElement | null;
    toggleBtn: HTMLButtonElement | null;
    dropdown: HTMLElement | null;
    disabled: boolean;
    coloredOptions?: boolean;
    badgeLabel: string;
    emptyText: string;
    optionDataAttr: string;
    optionIdPrefix: string;
    minWidth?: number;
    getItems: (query: string, filterActive: boolean) => SearchableComboItem[];
    onInputChange: (raw: string) => void;
    onPickItem: (item: SearchableComboItem) => void;
  }) {
    const {
      id,
      wrap,
      box,
      input,
      toggleBtn,
      dropdown,
      disabled,
      coloredOptions = false,
      badgeLabel,
      emptyText,
      optionDataAttr,
      optionIdPrefix,
      minWidth = 200,
      getItems,
      onInputChange,
      onPickItem
    } = config;
    let open = false;
    let filterActive = false;
    let highlightIndex = -1;
    let suppressNextFocusOpen = false;
    let renderedItems: SearchableComboItem[] = [];

    const focusWithoutReopen = () => {
      if (!input) return;
      suppressNextFocusOpen = true;
      try {
        input.focus();
      } finally {
        suppressNextFocusOpen = false;
      }
    };

    const close = () => {
      open = false;
      filterActive = false;
      highlightIndex = -1;
      if (dropdown) dropdown.hidden = true;
      if (input) {
        input.setAttribute("aria-expanded", "false");
        input.removeAttribute("aria-activedescendant");
      }
    };

    const renderDropdown = () => {
      if (!dropdown || !input || disabled) return;
      renderedItems = getItems(input.value, filterActive);
      if (highlightIndex >= renderedItems.length) highlightIndex = renderedItems.length - 1;

      if (renderedItems.length === 0) {
        dropdown.innerHTML = `<div class="jantt-tag-empty">${escapeHtml(emptyText)}</div>`;
      } else {
        dropdown.innerHTML = renderedItems
          .map((item, idx) => {
            const isHighlighted = idx === highlightIndex;
            const optionId = `${optionIdPrefix}-${idx}`;
            const optColor = item.color || DEFAULT_CATEGORY_COLOR;
            if (item.kind === "create") {
              return `<button type="button" id="${optionId}" role="option" aria-selected="${isHighlighted ? "true" : "false"}" class="jantt-field-option is-create ${isHighlighted ? "is-highlighted" : ""}" data-${optionDataAttr}="${idx}">
                <span class="jantt-status-dot" style="--status-accent: ${optColor};" aria-hidden="true"></span>
                <span class="jantt-tag-create-badge">${escapeHtml(badgeLabel)}</span>
                <span class="jantt-field-option-label">${escapeHtml(item.label)}</span>
              </button>`;
            }
            if (coloredOptions && item.kind === "existing") {
              return `<button type="button" id="${optionId}" role="option" aria-selected="${item.selected || isHighlighted ? "true" : "false"}" class="jantt-status-option ${item.selected ? "is-selected" : ""} ${isHighlighted ? "is-highlighted" : ""}" data-${optionDataAttr}="${idx}" style="--status-accent: ${optColor};">
                <span class="jantt-status-dot" aria-hidden="true"></span>
                <span class="jantt-status-opt-label">${escapeHtml(item.label)}</span>
                ${item.hint ? `<span class="jantt-field-option-hint">${escapeHtml(item.hint)}</span>` : ""}
                ${item.selected ? '<svg class="jantt-status-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>' : ""}
              </button>`;
            }
            return `<button type="button" id="${optionId}" role="option" aria-selected="${item.selected || isHighlighted ? "true" : "false"}" class="jantt-field-option ${item.selected ? "is-selected" : ""} ${isHighlighted ? "is-highlighted" : ""}" data-${optionDataAttr}="${idx}">
              ${item.kind === "existing" ? `<span class="jantt-status-dot" style="--status-accent: ${optColor};" aria-hidden="true"></span>` : ""}
              <span class="jantt-field-option-label">${escapeHtml(item.label)}</span>
              ${item.hint ? `<span class="jantt-field-option-hint">${escapeHtml(item.hint)}</span>` : ""}
              ${item.selected ? '<svg class="jantt-status-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>' : ""}
            </button>`;
          })
          .join("");

        dropdown.querySelectorAll<HTMLButtonElement>(`[data-${optionDataAttr}]`).forEach((btn, idx) => {
          btn.addEventListener("mousedown", (e) => e.preventDefault());
          btn.addEventListener("mouseenter", () => {
            highlightIndex = idx;
            dropdown.querySelectorAll('[role="option"]').forEach((el, i) => {
              el.classList.toggle("is-highlighted", i === idx);
              el.setAttribute("aria-selected", i === idx || el.classList.contains("is-selected") ? "true" : "false");
            });
          });
          btn.addEventListener("click", (e) => {
            e.stopPropagation();
            const picked = renderedItems[idx];
            if (picked) {
              onPickItem(picked);
              close();
              focusWithoutReopen();
            }
          });
        });
      }

      const activeOpt = highlightIndex >= 0 ? dropdown.querySelector(`#${optionIdPrefix}-${highlightIndex}`) : null;
      if (activeOpt) input.setAttribute("aria-activedescendant", activeOpt.id);
      else input.removeAttribute("aria-activedescendant");

      if (box) positionFloatingMenu(box, dropdown, minWidth);
    };

    const openCombo = (withFilter: boolean) => {
      if (disabled || !dropdown || !input) return;
      closeAllMenusExcept(id);
      open = true;
      filterActive = withFilter;
      highlightIndex = -1;
      dropdown.hidden = false;
      input.setAttribute("aria-expanded", "true");
      renderDropdown();
    };

    if (!disabled && input && box) {
      input.addEventListener("focus", () => {
        if (suppressNextFocusOpen) return;
        if (!open) openCombo(false);
      });
      input.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!open) openCombo(false);
      });
      input.addEventListener("input", () => {
        onInputChange(input.value);
        openCombo(true);
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          if (!open) openCombo(false);
          const opts = dropdown?.querySelectorAll<HTMLButtonElement>(`[data-${optionDataAttr}]`) ?? [];
          if (opts.length === 0) return;
          if (e.key === "ArrowDown") highlightIndex = highlightIndex < opts.length - 1 ? highlightIndex + 1 : 0;
          else highlightIndex = highlightIndex > 0 ? highlightIndex - 1 : opts.length - 1;
          renderDropdown();
          dropdown?.querySelector(".is-highlighted")?.scrollIntoView({ block: "nearest" });
        } else if (e.key === "Enter" && open && highlightIndex >= 0) {
          const picked = renderedItems[highlightIndex];
          if (picked) {
            e.preventDefault();
            e.stopPropagation();
            onPickItem(picked);
            close();
          }
        } else if (e.key === "Escape" && open) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      });
      if (toggleBtn) {
        toggleBtn.addEventListener("mousedown", (e) => e.preventDefault());
        toggleBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (open) close();
          else {
            input.focus();
            openCombo(false);
          }
        });
      }
      wrap?.addEventListener("focusout", (e) => {
        const nextFocus = e.relatedTarget as Node | null;
        if (nextFocus && wrap.contains(nextFocus)) return;
        close();
      });
    }

    closeHooks[id] = close;
    pointerDownHooks.push((target) => {
      if (open && target && !wrap?.contains(target)) close();
    });
    repositionHooks.push(() => {
      if (open && box && dropdown) positionFloatingMenu(box, dropdown, minWidth);
    });
  }

  // Colored Searchable/Creatable Category combobox
  let selectedCategoryKey = initial.category;
  let activeCategoryColor = initialCategoryColor;
  const syncTaskColorUI = (color: string, syncHexInput = true) => {
    const clean = sanitizeCssColor(color) || "";
    selectedTaskColor = clean;
    if (colorCatDot) colorCatDot.style.background = activeCategoryColor;
    if (colorResetBtn) {
      colorResetBtn.classList.toggle("is-active", !clean);
      colorResetBtn.setAttribute("aria-pressed", String(!clean));
    }
    if (colorReadout) {
      colorReadout.textContent = clean ? clean : "Default";
    }
    colorSwatchBtns.forEach((btn) => {
      const hex = btn.dataset.taskColor || "";
      const active = Boolean(clean) && hex.toLowerCase() === clean.toLowerCase();
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    if (colorInput) {
      colorInput.value = toHexColorInputValue(clean || activeCategoryColor);
    }
    if (syncHexInput && colorHexInput) {
      colorHexInput.value = clean;
    }
  };
  syncTaskColorUI(selectedTaskColor, false);

  if (!editLocked) {
    colorResetBtn?.addEventListener("click", () => syncTaskColorUI(""));
    colorSwatchBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const hex = btn.dataset.taskColor || "";
        syncTaskColorUI(hex);
      });
    });
    colorInput?.addEventListener("input", () => syncTaskColorUI(colorInput.value.toUpperCase()));
    colorInput?.addEventListener("change", () => syncTaskColorUI(colorInput.value.toUpperCase()));
    colorHexInput?.addEventListener("input", () => {
      const raw = colorHexInput.value.trim();
      if (!raw) {
        syncTaskColorUI("", false);
        return;
      }
      const safe = sanitizeCssColor(raw);
      if (safe) syncTaskColorUI(safe, false);
    });
    colorHexInput?.addEventListener("blur", () => syncTaskColorUI(selectedTaskColor, true));
  }

  const updateCategoryBoxAppearance = (color: string, label: string) => {
    activeCategoryColor = sanitizeCssColor(color, DEFAULT_CATEGORY_COLOR);
    if (categoryBox) {
      categoryBox.style.setProperty("--combo-accent", color);
      categoryBox.classList.toggle("is-neutral", !categoryInput?.value.trim());
    }
    if (headerCatPill && label.trim()) {
      headerCatPill.style.background = `color-mix(in srgb, ${color} 12%, transparent)`;
      headerCatPill.style.borderColor = `color-mix(in srgb, ${color} 31%, transparent)`;
      const dot = headerCatPill.querySelector<HTMLElement>(".jantt-hover-dot");
      if (dot) dot.style.background = color;
      const text = headerCatPill.querySelector<HTMLElement>(".jantt-sidebar-header-cat-text");
      if (text) text.textContent = label;
    }
    syncTaskColorUI(selectedTaskColor, false);
  };

  bindSearchableCombobox({
    id: "category",
    wrap: categoryWrap,
    box: categoryBox,
    input: categoryInput,
    toggleBtn: categoryToggle,
    dropdown: categoryDropdown,
    disabled: editLocked,
    coloredOptions: true,
    badgeLabel: "+ New category",
    emptyText: "No categories yet — type to create one",
    optionDataAttr: "cat-pick",
    optionIdPrefix: `${uid}-cat-opt`,
    minWidth: 200,
    getItems: (query, filterActive) => {
      const { matches, canCreate, draft, draftColor } = filterCategorySuggestions(
        availableCategories,
        query,
        filterActive
      );
      return [
        ...matches.map((catOpt) => ({
          kind: "existing" as const,
          value: catOpt.key,
          label: catOpt.label,
          color: catOpt.color,
          hint: catOpt.label !== catOpt.key ? catOpt.key : undefined,
          selected: catOpt.key === selectedCategoryKey
        })),
        ...(canCreate
          ? [{ kind: "create" as const, value: draft, label: draft, color: draftColor }]
          : [])
      ];
    },
    onInputChange: (raw) => {
      const resolved = resolveCategoryChoice(raw, categories, [task, ...allTasks]);
      selectedCategoryKey = resolved ? resolved.key : "";
      updateCategoryBoxAppearance(resolved?.color ?? "#64748B", resolved?.label || catLabel);
    },
    onPickItem: (item) => {
      if (categoryInput) categoryInput.value = item.label;
      selectedCategoryKey = item.value;
      updateCategoryBoxAppearance(item.color || DEFAULT_CATEGORY_COLOR, item.label);
    }
  });

  // Searchable/Creatable Assignee combobox (with member/team avatar colors)
  let assigneeValue = trimmedInitialAssignee;
  const resolveAssigneeOptionForInput = (raw: string): PlanAssigneeOption | undefined => {
    const clean = raw.trim();
    if (!clean) return undefined;
    const lower = clean.toLowerCase();
    const handle = clean.replace(/^@+/, "").toLowerCase();
    return availableAssignees.find(
      (a) =>
        a.value.toLowerCase() === lower ||
        a.label.toLowerCase() === lower ||
        (a.username && a.username.replace(/^@+/, "").toLowerCase() === handle)
    );
  };
  const updateAssigneeBoxAppearance = (color: string, hasAssignee: boolean) => {
    if (!assigneeBox) return;
    assigneeBox.style.setProperty("--combo-accent", color);
    assigneeBox.classList.toggle("is-neutral", !hasAssignee);
  };

  bindSearchableCombobox({
    id: "assignee",
    wrap: assigneeWrap,
    box: assigneeBox,
    input: assigneeInput,
    toggleBtn: assigneeToggle,
    dropdown: assigneeDropdown,
    disabled: editLocked,
    badgeLabel: "+ Assign",
    emptyText: "No saved members yet — type an assignee name",
    optionDataAttr: "assignee-pick",
    optionIdPrefix: `${uid}-assignee-opt`,
    minWidth: 200,
    getItems: (query, filterActive) => {
      const { matches, canCreate, draft } = filterAssigneeSuggestions(availableAssignees, query, filterActive);
      const clearRow: SearchableComboItem[] =
        !filterActive && (assigneeValue || query.trim())
          ? [{ kind: "clear", value: "", label: "Unassigned (clear)" }]
          : [];
      return [
        ...clearRow,
        ...matches.map((person) => ({
          kind: "existing" as const,
          value: person.value,
          label: person.label,
          color: person.color,
          hint: person.subtitle,
          selected:
            assigneeValue.length > 0 &&
            (person.value === assigneeValue || person.label.toLowerCase() === query.trim().toLowerCase())
        })),
        ...(canCreate ? [{ kind: "create" as const, value: draft, label: draft, color: DEFAULT_CATEGORY_COLOR }] : [])
      ];
    },
    onInputChange: (raw) => {
      const matched = resolveAssigneeOptionForInput(raw);
      assigneeValue = matched ? matched.value : raw.trim();
      updateAssigneeBoxAppearance(matched ? matched.color : DEFAULT_CATEGORY_COLOR, Boolean(raw.trim()));
    },
    onPickItem: (item) => {
      if (item.kind === "clear") {
        if (assigneeInput) assigneeInput.value = "";
        assigneeValue = "";
        updateAssigneeBoxAppearance("#64748B", false);
        return;
      }
      if (assigneeInput) assigneeInput.value = item.label;
      assigneeValue = item.value;
      updateAssigneeBoxAppearance(item.color || DEFAULT_CATEGORY_COLOR, true);
    }
  });

  // Colored Priority dropdown (shares colored picker mechanics with Status)
  const knownSidebarPriority = new Set(PRIORITY_META_OPTIONS.map((o) => o.id));
  const allPriorityEntries: ColoredSelectEntry[] = [
    ...(knownSidebarPriority.has(initial.priority)
      ? []
      : [{ value: initial.priority, label: initial.priority, color: getTaskPriorityMeta(initial.priority).color }]),
    ...PRIORITY_META_OPTIONS.map((o) => ({ value: o.id, label: o.label, color: o.color }))
  ];
  const priorityPickerCtrl = bindColoredSelectPicker({
    id: "priority",
    picker: priorityPicker,
    trigger: priorityTrigger,
    menu: priorityMenu,
    entries: allPriorityEntries,
    initialValue: initial.priority,
    dataAttr: "priority",
    disabled: editLocked
  });

  // Colored Status dropdown (shares colored picker mechanics with Priority + bidirectional progress sync)
  const knownSidebarStatus = new Map(statusOptions);
  const allSidebarStatusEntries: ColoredSelectEntry[] = (
    knownSidebarStatus.has(initial.status)
      ? [...statusOptions]
      : [[initial.status, initial.status], ...statusOptions]
  ).map(([val, lbl]) => ({
    value: val,
    label: lbl,
    color: customStatusColors.get(val) ?? getTaskStatusMeta(val).color
  }));

  // An automatic status shows what it is right now and the rows it waits on (computed, never stored).
  const statusResolvedEl = q<HTMLElement>("#jantt-sidebar-status-resolved");
  const statusTasksById = new Map<string, Task>();
  for (const t of allTasks) if (t && !t._deleted && t.id) statusTasksById.set(t.id, t);
  const updateResolvedStatusHint = (statusValue: string) => {
    if (!statusResolvedEl) return;
    const opt = statusRegistry && statusValue ? statusRegistry.get(statusValue) : undefined;
    if (!statusRegistry || !opt?.auto) {
      statusResolvedEl.hidden = true;
      statusResolvedEl.textContent = "";
      return;
    }
    const resolved = resolveTaskStatus({ ...task, status: statusValue }, statusRegistry, statusTasksById);
    statusResolvedEl.textContent = `→ ${formatResolvedStatusLabel(resolved, 3)}`;
    statusResolvedEl.title = formatResolvedStatusLabel(resolved, resolved.blockers.length);
    statusResolvedEl.hidden = false;
  };
  updateResolvedStatusHint(initial.status);
  const statusPickerCtrl = bindColoredSelectPicker({
    id: "status",
    picker: statusPicker,
    trigger: statusTrigger,
    menu: statusMenu,
    entries: allSidebarStatusEntries,
    initialValue: initial.status,
    dataAttr: "status",
    disabled: readOnly,
    onSelectValue: (nextStatus) => {
      updateResolvedStatusHint(nextStatus);
      if (!progInput || !progVal || !nextStatus) return;
      const synced = syncTaskProgressAndStatus(
        { status: nextStatus },
        { progress: parseInt(progInput.value, 10) / 100 },
        statusRegistry
      );
      if (synced.progress !== undefined && synced.progress !== null) {
        const newPct = Math.round(synced.progress * 100);
        progInput.value = String(newPct);
        progVal.textContent = `${newPct}%`;
      }
    }
  });

  // Progress slider feedback with bidirectional status sync
  const syncProgToStatus = () => {
    if (!progInput || !progVal) return;
    const pVal = parseInt(progInput.value, 10);
    progVal.textContent = `${pVal}%`;
    const synced = syncTaskProgressAndStatus(
      { progress: pVal / 100 },
      { status: statusPickerCtrl.getValue() || undefined },
      statusRegistry
    );
    const nextStatus = synced.status;
    if (nextStatus && nextStatus !== statusPickerCtrl.getValue()) {
      statusPickerCtrl.setValue(nextStatus);
      updateResolvedStatusHint(nextStatus);
    }
  };

  progInput?.addEventListener("input", syncProgToStatus);
  progInput?.addEventListener("change", syncProgToStatus);

  // Custom attributes: select existing names/values from the plan, filter while typing, or leave custom text.
  const originalFields: Record<string, unknown> = task.fields ? { ...task.fields } : {};
  const fieldDraft: Record<string, string> = {};
  Object.entries(originalFields).forEach(([k, v]) => {
    fieldDraft[k] = formatCustomFieldValue(v);
  });
  let fieldsDirty = false;
  let pendingNewKey = "";
  let pendingNewVal = "";

  type FieldComboTarget =
    | { kind: "new-key"; input: HTMLInputElement; wrap: HTMLElement }
    | { kind: "new-val"; input: HTMLInputElement; wrap: HTMLElement }
    | { kind: "row-val"; fieldKey: string; input: HTMLInputElement; wrap: HTMLElement };
  let activeFieldTarget: FieldComboTarget | null = null;
  let fieldFilterActive = false;
  let fieldHighlightIndex = -1;
  let suppressNextFieldFocusOpen = false;

  const focusFieldWithoutReopen = (inp: HTMLInputElement) => {
    suppressNextFieldFocusOpen = true;
    try {
      inp.focus();
    } finally {
      suppressNextFieldFocusOpen = false;
    }
  };

  const buildFieldsCatalog = () =>
    collectPlanCustomAttributes(
      [...allTasks.filter((t) => t && t.id !== task.id), { ...task, fields: { ...originalFields, ...fieldDraft } }],
      allCustomFields
    );

  function closeFieldCombo() {
    if (activeFieldTarget) {
      activeFieldTarget.input.setAttribute("aria-expanded", "false");
      activeFieldTarget.input.removeAttribute("aria-activedescendant");
    }
    activeFieldTarget = null;
    fieldFilterActive = false;
    fieldHighlightIndex = -1;
    if (fieldsDropdown) fieldsDropdown.hidden = true;
  }

  const applyFieldComboPick = (picked: string) => {
    if (!activeFieldTarget) return;
    const target = activeFieldTarget;
    if (target.kind === "new-key") {
      target.input.value = picked;
      pendingNewKey = picked;
      closeFieldCombo();
      const valInp = q<HTMLInputElement>("#jantt-new-field-val");
      const valWrap = valInp?.closest<HTMLElement>(".jantt-field-input-wrap");
      if (valInp && valWrap) {
        valInp.focus();
        openFieldCombo({ kind: "new-val", input: valInp, wrap: valWrap }, false);
      }
      return;
    }
    if (target.kind === "new-val") {
      target.input.value = picked;
      pendingNewVal = picked;
      closeFieldCombo();
      focusFieldWithoutReopen(target.input);
      return;
    }
    target.input.value = picked;
    fieldDraft[target.fieldKey] = picked;
    fieldsDirty = true;
    closeFieldCombo();
    focusFieldWithoutReopen(target.input);
  };

  const renderFieldDropdown = () => {
    if (!fieldsDropdown || !activeFieldTarget || editLocked) return;
    const catalog = buildFieldsCatalog();
    const target = activeFieldTarget;
    type FieldComboItem = { type: "existing" | "create"; value: string; hint?: string; selected?: boolean };
    let items: FieldComboItem[] = [];
    let emptyMsg = "";
    let badgeText = "+ New";

    if (target.kind === "new-key") {
      const { matches, canCreate, draft } = filterCustomAttributeKeySuggestions(
        catalog.keys,
        Object.keys(fieldDraft),
        target.input.value
      );
      badgeText = "+ New attribute";
      items = [
        ...matches.map((k) => {
          const vals = getCustomAttributeValues(catalog, k);
          const preview = vals.slice(0, 2).join(", ") + (vals.length > 2 ? ", ..." : "");
          return { type: "existing" as const, value: k, hint: preview || undefined };
        }),
        ...(canCreate ? [{ type: "create" as const, value: draft }] : [])
      ];
      emptyMsg =
        catalog.keys.length === 0
          ? "No existing attributes yet — type a name"
          : "All existing attributes are on this task — type a new name";
    } else {
      const liveKey = q<HTMLInputElement>("#jantt-new-field-key")?.value ?? pendingNewKey;
      const attrKey = target.kind === "row-val" ? target.fieldKey : liveKey.trim();
      if (!attrKey) {
        emptyMsg = "Select or type an attribute name first";
      } else {
        const knownValues = getCustomAttributeValues(catalog, attrKey);
        const currentVal = target.input.value.trim();
        const { matches, canCreate, draft } = filterCustomAttributeValueSuggestions(
          knownValues,
          target.input.value,
          fieldFilterActive
        );
        badgeText = "+ New value";
        items = [
          ...matches.map((v) => ({
            type: "existing" as const,
            value: v,
            selected: currentVal.length > 0 && v.toLowerCase() === currentVal.toLowerCase()
          })),
          ...(canCreate ? [{ type: "create" as const, value: draft }] : [])
        ];
        emptyMsg = `No saved values for "${attrKey}" yet — type any value`;
      }
    }

    if (fieldHighlightIndex >= items.length) fieldHighlightIndex = items.length - 1;

    if (items.length === 0) {
      fieldsDropdown.innerHTML = `<div class="jantt-tag-empty">${escapeHtml(emptyMsg)}</div>`;
    } else {
      fieldsDropdown.innerHTML = items
        .map((item, idx) => {
          const isHighlighted = idx === fieldHighlightIndex;
          const optionId = `${uid}-field-opt-${idx}`;
          if (item.type === "create") {
            return `<button type="button" id="${optionId}" role="option" aria-selected="${isHighlighted ? "true" : "false"}" class="jantt-field-option is-create ${isHighlighted ? "is-highlighted" : ""}" data-field-pick="${escapeHtml(item.value)}" data-field-pick-kind="create"><span class="jantt-tag-create-badge">${escapeHtml(badgeText)}</span><span class="jantt-field-option-label">${escapeHtml(item.value)}</span></button>`;
          }
          return `<button type="button" id="${optionId}" role="option" aria-selected="${item.selected || isHighlighted ? "true" : "false"}" class="jantt-field-option ${item.selected ? "is-selected" : ""} ${isHighlighted ? "is-highlighted" : ""}" data-field-pick="${escapeHtml(item.value)}" data-field-pick-kind="existing"><span class="jantt-field-option-label">${escapeHtml(item.value)}</span>${item.hint ? `<span class="jantt-field-option-hint">${escapeHtml(item.hint)}</span>` : ""}${item.selected ? '<svg class="jantt-status-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>' : ""}</button>`;
        })
        .join("");

      fieldsDropdown.querySelectorAll<HTMLButtonElement>("[data-field-pick]").forEach((optBtn, idx) => {
        optBtn.addEventListener("mousedown", (e) => e.preventDefault());
        optBtn.addEventListener("mouseenter", () => {
          fieldHighlightIndex = idx;
          fieldsDropdown.querySelectorAll(".jantt-field-option").forEach((el, i) => {
            el.classList.toggle("is-highlighted", i === idx);
            el.setAttribute("aria-selected", i === idx || el.classList.contains("is-selected") ? "true" : "false");
          });
        });
        optBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          applyFieldComboPick(optBtn.dataset.fieldPick ?? "");
        });
      });
    }

    const activeOpt = fieldHighlightIndex >= 0 ? fieldsDropdown.querySelector(`#${uid}-field-opt-${fieldHighlightIndex}`) : null;
    if (activeOpt) target.input.setAttribute("aria-activedescendant", activeOpt.id);
    else target.input.removeAttribute("aria-activedescendant");

    positionFloatingMenu(target.wrap, fieldsDropdown, 190);
  };

  function openFieldCombo(target: FieldComboTarget, withFilter: boolean) {
    if (editLocked || !fieldsDropdown) return;
    if (activeFieldTarget && activeFieldTarget.input !== target.input) {
      activeFieldTarget.input.setAttribute("aria-expanded", "false");
      activeFieldTarget.input.removeAttribute("aria-activedescendant");
    }
    closeAllMenusExcept("fields");
    activeFieldTarget = target;
    fieldFilterActive = withFilter;
    fieldHighlightIndex = -1;
    fieldsDropdown.hidden = false;
    target.input.setAttribute("aria-expanded", "true");
    renderFieldDropdown();
  }

  closeHooks.fields = closeFieldCombo;
  pointerDownHooks.push((target) => {
    if (activeFieldTarget && target && !activeFieldTarget.wrap.contains(target) && !fieldsDropdown?.contains(target)) {
      closeFieldCombo();
    }
  });
  repositionHooks.push(() => {
    if (activeFieldTarget && fieldsDropdown && !fieldsDropdown.hidden) {
      positionFloatingMenu(activeFieldTarget.wrap, fieldsDropdown, 190);
    }
  });

  const bindFieldComboboxInput = (
    target: FieldComboTarget,
    toggleBtn: HTMLButtonElement | null,
    options: {
      onValueInput: (value: string) => void;
      onUnpickedEnter?: () => void;
    }
  ) => {
    const { input } = target;
    const isThisOpen = () => Boolean(fieldsDropdown && !fieldsDropdown.hidden && activeFieldTarget?.input === input);

    input.addEventListener("focus", () => {
      if (suppressNextFieldFocusOpen) return;
      if (!isThisOpen()) openFieldCombo(target, false);
    });
    input.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!isThisOpen()) openFieldCombo(target, false);
    });
    input.addEventListener("input", () => {
      options.onValueInput(input.value);
      openFieldCombo(target, true);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!isThisOpen()) openFieldCombo(target, false);
        const opts = fieldsDropdown?.querySelectorAll<HTMLButtonElement>("[data-field-pick]") ?? [];
        if (opts.length === 0) return;
        if (e.key === "ArrowDown") fieldHighlightIndex = fieldHighlightIndex < opts.length - 1 ? fieldHighlightIndex + 1 : 0;
        else fieldHighlightIndex = fieldHighlightIndex > 0 ? fieldHighlightIndex - 1 : opts.length - 1;
        renderFieldDropdown();
        fieldsDropdown?.querySelector(".is-highlighted")?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter") {
        const highlighted =
          isThisOpen() && fieldHighlightIndex >= 0
            ? fieldsDropdown?.querySelectorAll<HTMLButtonElement>("[data-field-pick]")[fieldHighlightIndex]
            : null;
        if (highlighted) {
          e.preventDefault();
          e.stopPropagation();
          applyFieldComboPick(highlighted.dataset.fieldPick ?? "");
          return;
        }
        closeFieldCombo();
        if (options.onUnpickedEnter) {
          e.preventDefault();
          options.onUnpickedEnter();
        }
      } else if (e.key === "Escape" && isThisOpen()) {
        e.preventDefault();
        e.stopPropagation();
        closeFieldCombo();
      }
    });

    if (toggleBtn) {
      toggleBtn.addEventListener("mousedown", (e) => e.preventDefault());
      toggleBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (isThisOpen()) {
          closeFieldCombo();
        } else {
          input.focus();
          openFieldCombo(target, false);
        }
      });
    }
  };

  if (fieldsContainer) {
    fieldsContainer.addEventListener("focusout", (e) => {
      const nextFocus = e.relatedTarget as Node | null;
      if (nextFocus && (fieldsDropdown?.contains(nextFocus) || activeFieldTarget?.wrap.contains(nextFocus))) {
        return;
      }
      closeFieldCombo();
    });
  }

  const renderFieldsSection = () => {
    if (!fieldsContainer) return;
    closeFieldCombo();

    const entries = Object.entries(fieldDraft);
    let markup = "";
    if (entries.length === 0) {
      markup += `<div style="font-size: 12px; color: var(--jantt-text-dim); font-style: italic;">${html("noAttributes")}</div>`;
    } else {
      entries.forEach(([key, val]) => {
        const rowWrapAttrs = editLocked
          ? ""
          : `role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${uid}-fields-listbox" autocomplete="off"`;
        markup += `
          <div class="jantt-sidebar-field-row">
            <span class="jantt-sidebar-field-key" title="${escapeHtml(key)}">${escapeHtml(key)}:</span>
            <div class="jantt-field-input-wrap">
              <input type="text" data-field-val-key="${escapeHtml(key)}" aria-label="${escapeHtml(key)}" value="${escapeHtml(val)}" class="jantt-input jantt-input-sm jantt-field-combo-input ${!editLocked ? "has-chevron" : ""}" ${rowWrapAttrs} ${disabledIf(editLocked)} />
              ${!editLocked ? `<button type="button" class="jantt-field-combo-chevron" data-field-toggle-val="${escapeHtml(key)}" tabindex="-1" aria-label="Show saved values for ${escapeHtml(key)}">${chevronSvgHtml}</button>` : ""}
            </div>
            ${!editLocked ? `<button type="button" data-del-field-key="${escapeHtml(key)}" aria-label="${html("removeAttributeNamed", { name: key })}" class="jantt-btn jantt-btn-secondary" style="padding: 2px 6px; font-size: 11px; height: 26px; display: inline-flex; align-items: center; justify-content: center;" title="${html("removeAttribute")}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></button>` : ""}
          </div>
        `;
      });
    }

    if (!editLocked) {
      markup += `
        <div class="jantt-sidebar-field-add-row">
          <div class="jantt-field-input-wrap jantt-field-key-wrap">
            <input type="text" id="jantt-new-field-key" aria-label="${html("newAttributeName")}" value="${escapeHtml(pendingNewKey)}" class="jantt-input jantt-input-sm jantt-field-combo-input has-chevron" style="font-size: 11.5px;" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${uid}-fields-listbox" placeholder="${html("attributeNameExample")}" autocomplete="off" />
            <button type="button" class="jantt-field-combo-chevron" id="jantt-new-field-key-toggle" tabindex="-1" aria-label="${html("showAttributeNames")}">${chevronSvgHtml}</button>
          </div>
          <div class="jantt-field-input-wrap">
            <input type="text" id="jantt-new-field-val" aria-label="${html("newAttributeValue")}" value="${escapeHtml(pendingNewVal)}" class="jantt-input jantt-input-sm jantt-field-combo-input has-chevron" style="font-size: 11.5px;" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${uid}-fields-listbox" placeholder="${html("attributeValueExample")}" autocomplete="off" />
            <button type="button" class="jantt-field-combo-chevron" id="jantt-new-field-val-toggle" tabindex="-1" aria-label="${html("showAttributeValues")}">${chevronSvgHtml}</button>
          </div>
          <button type="button" id="jantt-add-field-btn" class="jantt-btn jantt-btn-secondary" style="font-size: 11.5px; white-space: nowrap; height: 28px;">${html("add")}</button>
        </div>
      `;
    }

    fieldsContainer.innerHTML = markup;

    fieldsContainer.querySelectorAll<HTMLButtonElement>("[data-del-field-key]").forEach((btn) => {
      btn.addEventListener("click", () => {
        delete fieldDraft[btn.dataset.delFieldKey!];
        fieldsDirty = true;
        renderFieldsSection();
      });
    });

    fieldsContainer.querySelectorAll<HTMLInputElement>("[data-field-val-key]").forEach((inp) => {
      const key = inp.dataset.fieldValKey!;
      const wrap = inp.closest<HTMLElement>(".jantt-field-input-wrap");
      const toggleBtn = wrap?.querySelector<HTMLButtonElement>("[data-field-toggle-val]") ?? null;
      if (!editLocked && wrap) {
        bindFieldComboboxInput({ kind: "row-val", fieldKey: key, input: inp, wrap }, toggleBtn, {
          onValueInput: (value) => {
            fieldDraft[key] = value;
            fieldsDirty = true;
          }
        });
      } else {
        inp.addEventListener("input", () => {
          fieldDraft[key] = inp.value;
          fieldsDirty = true;
        });
      }
    });

    const addBtn = fieldsContainer.querySelector<HTMLButtonElement>("#jantt-add-field-btn");
    const keyInput = fieldsContainer.querySelector<HTMLInputElement>("#jantt-new-field-key");
    const valInput = fieldsContainer.querySelector<HTMLInputElement>("#jantt-new-field-val");
    const keyWrap = keyInput?.closest<HTMLElement>(".jantt-field-input-wrap");
    const valWrap = valInput?.closest<HTMLElement>(".jantt-field-input-wrap");
    const keyToggle = fieldsContainer.querySelector<HTMLButtonElement>("#jantt-new-field-key-toggle");
    const valToggle = fieldsContainer.querySelector<HTMLButtonElement>("#jantt-new-field-val-toggle");

    const handleAdd = () => {
      const k = (keyInput?.value ?? pendingNewKey).trim();
      if (!k) return;
      fieldDraft[k] = (valInput?.value ?? pendingNewVal).trim();
      pendingNewKey = "";
      pendingNewVal = "";
      fieldsDirty = true;
      renderFieldsSection();
    };

    addBtn?.addEventListener("click", handleAdd);

    if (keyInput && keyWrap) {
      bindFieldComboboxInput({ kind: "new-key", input: keyInput, wrap: keyWrap }, keyToggle, {
        onValueInput: (value) => {
          pendingNewKey = value;
        },
        onUnpickedEnter: () => {
          valInput?.focus();
        }
      });
    }

    if (valInput && valWrap) {
      bindFieldComboboxInput({ kind: "new-val", input: valInput, wrap: valWrap }, valToggle, {
        onValueInput: (value) => {
          pendingNewVal = value;
        },
        onUnpickedEnter: handleAdd
      });
    }
  };

  renderFieldsSection();

  const onDocumentPointerDown = (e: PointerEvent) => {
    const target = e.target as Node | null;
    pointerDownHooks.forEach((fn) => fn(target));
  };
  const onMenuReposition = () => {
    repositionHooks.forEach((fn) => fn());
  };
  document.addEventListener("pointerdown", onDocumentPointerDown, true);
  sidebarBody?.addEventListener("scroll", onMenuReposition);
  window.addEventListener("resize", onMenuReposition);
  cleanupTasks.push(() => {
    document.removeEventListener("pointerdown", onDocumentPointerDown, true);
    sidebarBody?.removeEventListener("scroll", onMenuReposition);
    window.removeEventListener("resize", onMenuReposition);
  });

  /** The fields the user changed, ready to merge onto the task. */
  const collectChanges = (): Partial<Task> => {
    const patch: Partial<Task> = {};
    const label = labelInput?.value.trim() ?? "";
    if (labelInput && labelInput.value !== initial.label && label && label !== initial.label.trim()) {
      patch.label = label;
      if (original.name !== undefined) patch.name = label;
    }
    if (categoryInput && (selectedCategoryKey !== initial.category || categoryInput.value !== initialCategoryLabel)) {
      const rawCat = categoryInput.value.trim();
      const resolvedCat = resolveCategoryChoice(rawCat, categories, [task, ...allTasks]);
      const nextCat = resolvedCat ? resolvedCat.key : initial.category;
      if (nextCat !== initial.category) patch.category = nextCat;
    }
    const nextColor = sanitizeCssColor(selectedTaskColor) || "";
    if (nextColor !== initial.color) patch.color = nextColor || undefined;
    const effectiveTags = commitPendingTagInput(selectedTags, tagsInput?.value || "", allRenderedTags());
    if (!areTagListsEqual(effectiveTags, initialTags)) {
      patch.tags = effectiveTags.length > 0 ? effectiveTags : undefined;
    }
    const nextStart = currentStartValue();
    const nextEnd = currentEndValue();
    if (nextStart && nextStart !== initial.start) patch.start = nextStart;
    if (nextEnd && nextEnd !== initial.end) patch.end = nextEnd;
    if (depsDirty) patch.dependsOn = currentDependsOn();
    if (assigneeInput) {
      const text = assigneeInput.value.trim();
      let resolvedAssignee = text;
      if (text) {
        const pickedMatch = assigneeValue ? availableAssignees.find((a) => a.value === assigneeValue) : undefined;
        if (pickedMatch && pickedMatch.label.toLowerCase() === text.toLowerCase()) {
          resolvedAssignee = pickedMatch.value;
        } else {
          const textMatch = resolveAssigneeOptionForInput(text);
          if (textMatch) resolvedAssignee = textMatch.value;
        }
      }
      const assigneeUntouched =
        assigneeValue === trimmedInitialAssignee &&
        assigneeInput.value === initialAssigneeLabel;
      if (!assigneeUntouched && resolvedAssignee !== trimmedInitialAssignee) {
        patch.assignee = resolvedAssignee || undefined;
      }
    }
    const priorityValue = priorityPickerCtrl.getValue();
    if (priorityValue !== initial.priority) patch.priority = priorityValue || undefined;
    if (wbsInput && wbsInput.value !== String(task.wbs ?? "")) patch.wbs = wbsInput.value || undefined;
    if (costInput && costInput.value !== initial.cost) {
      const cost = parseFloat(costInput.value);
      if (costInput.value.trim() === "") patch.estimatedCost = undefined;
      else if (Number.isFinite(cost)) patch.estimatedCost = cost;
    }

    // Status and progress are only written when changed (status alone derives progress & v.v.).
    const statusPatch: Partial<Task> = {};
    const statusValue = statusPickerCtrl.getValue();
    if (statusValue !== initial.status) statusPatch.status = statusValue || undefined;
    if (progInput && parseInt(progInput.value, 10) !== initial.progress) statusPatch.progress = parseInt(progInput.value, 10) / 100;
    if (Object.keys(statusPatch).length > 0) {
      Object.assign(patch, syncTaskProgressAndStatus(statusPatch, task, statusRegistry));
    }

    if (notesInput && notesInput.value !== initialNotesValue) patch.notes = notesInput.value;

    const liveKeyInput = fieldsContainer?.querySelector<HTMLInputElement>("#jantt-new-field-key");
    const liveValInput = fieldsContainer?.querySelector<HTMLInputElement>("#jantt-new-field-val");
    const pendingKey = (liveKeyInput ? liveKeyInput.value : pendingNewKey).trim();
    const pendingVal = (liveValInput ? liveValInput.value : pendingNewVal).trim();
    if (fieldsDirty || pendingKey) {
      const effectiveDraft: Record<string, string> = { ...fieldDraft };
      if (pendingKey) effectiveDraft[pendingKey] = pendingVal;
      const nextFields: Record<string, unknown> = {};
      let changed = Object.keys(originalFields).some((k) => !(k in effectiveDraft));
      Object.entries(effectiveDraft).forEach(([k, text]) => {
        const had = Object.prototype.hasOwnProperty.call(originalFields, k);
        if (had && text === formatCustomFieldValue(originalFields[k])) {
          nextFields[k] = originalFields[k];
        } else {
          nextFields[k] = parseCustomFieldValue(text, had ? originalFields[k] : "");
          changed = true;
        }
      });
      if (changed) patch.fields = Object.keys(nextFields).length > 0 ? nextFields : undefined;
    }
    return patch;
  };

  const isDirty = () => !readOnly && Object.keys(collectChanges()).length > 0;
  const showUnsavedNotice = (discard: () => void, noticeText = text("unsaved")) => {
    if (!unsavedNotice) {
      discard();
      return;
    }
    unsavedNotice.style.display = "flex";
    unsavedNotice.innerHTML =
      `<span>${escapeHtml(noticeText)}</span>` +
      '<button type="button" class="jantt-btn jantt-btn-secondary" id="jantt-sidebar-discard" style="padding: 3px 8px; font-size: 11px; margin-left: auto;">Discard</button>';
    const discardBtn = unsavedNotice.querySelector<HTMLButtonElement>("#jantt-sidebar-discard");
    discardBtn?.addEventListener("click", () => discard());
    discardBtn?.focus();
  };

  const navigateToNotes = (action: () => void) => {
    const proceed = () => {
      onClose();
      action();
    };
    if (!isDirty()) {
      proceed();
      return;
    }
    showUnsavedNotice(proceed, "Save or discard task edits before switching to Notes.");
  };

  q("#jantt-sidebar-add-note")?.addEventListener("click", () => {
    if (onAddNote) navigateToNotes(() => onAddNote());
  });
  q("#jantt-sidebar-manage-notes")?.addEventListener("click", () => {
    if (onOpenTaskNotes) navigateToNotes(() => onOpenTaskNotes());
  });
  container.querySelectorAll<HTMLButtonElement>(".jantt-sidebar-note-row").forEach((btn) => {
    btn.addEventListener("click", () => {
      const noteId = btn.dataset.taskNoteId;
      if (onOpenTaskNotes) navigateToNotes(() => onOpenTaskNotes(noteId));
    });
  });

  // Delete Task Handler
  q("#jantt-sidebar-delete")?.addEventListener("click", () => {
    if (confirm(text("confirmDelete", { task: task.label || task.id }))) {
      onDelete?.();
    }
  });

  // Save Task Handler: the task as it was opened plus exactly the user's changes.
  q("#jantt-sidebar-save")?.addEventListener("click", () => {
    const patch = collectChanges();
    const nextTask: Task = { ...original, ...patch };
    if (
      typeof nextTask.progress === "number" &&
      nextTask.progress >= 1 &&
      nextTask.status !== "completed" &&
      nextTask.status !== "done" &&
      // A board's custom status (or any id that is not built-in) is never rewritten
      (!nextTask.status || getTaskStatusMeta(nextTask.status).isKnown) &&
      !("status" in patch)
    ) {
      nextTask.status = "completed";
    }
    onSave(nextTask);
  });

  return {
    isDirty,
    showUnsavedNotice,
    dispose: () => {
      cleanupTasks.forEach((fn) => fn());
    }
  };
}
