import { TaskLayout, DependencyLine, Person, Team, TimeFormat, TimelineLabels } from "../types";
import { InteractionController } from "../controller";
import { createTimelineDateFormatter, formatTimelineLabel, resolveTimelineLabels } from "../timeline-labels";
import { TooltipController } from "./tooltip";
import { addDays, getDatePart, getTodayISODate, MINUTES_PER_DAY } from "../date-math";
import { resolveTaskAssignee } from "../team-resolver";
import { isTaskDone, sanitizeCssColor } from "../utils";
import type { AutoColorPlanContext } from "../auto-color";
import { getReadableTextOnColor } from "../auto-color";

export interface TaskBarsProps {
  taskLayouts: TaskLayout[];
  dependencies: DependencyLine[];
  depPathElements: Map<string, SVGPathElement>;
  showCritical: boolean;
  showBaselines: boolean;
  readOnly?: boolean;
  timeFormat?: TimeFormat;
  /** When true (label column hidden), renders readable labels beside milestones and narrow bars. */
  showOutsideLabels?: boolean;
  autoColorContext?: AutoColorPlanContext;
  people?: Person[];
  teams?: Team[];
  controller: InteractionController;
  tooltip: TooltipController;
  /** Localized bar/milestone text; omitted fields fall back to English. */
  labels?: Partial<TimelineLabels>;
}

const DONE_BACKGROUND = "var(--jantt-bar-done, #64748B)";
const NARROW_BAR_LABEL_THRESHOLD_PX = 104;
/** Minimum bar width (px) at which the top-right percentage micro-badge is rendered. */
export const BAR_PERCENT_MIN_WIDTH_PX = 56;
/** Task bar heights at or below this threshold use tighter top-right badge positioning. */
const COMPACT_BAR_HEIGHT_THRESHOLD_PX = 22;

/**
 * Renders task bars, milestone diamonds, baseline ghost bars, progress indicators, and link ports.
 */
export interface TaskBarNode {
  bar: HTMLElement;
  baseline?: HTMLElement;
  outsideLabel?: HTMLElement;
  isMilestone: boolean;
}

export function renderTaskBars(props: TaskBarsProps, container: HTMLElement): { barNodes: Map<string, TaskBarNode> } {
  const labels = resolveTimelineLabels(props.labels);
  const formatDate = createTimelineDateFormatter(labels.locale, props.timeFormat);
  const barNodes = new Map<string, TaskBarNode>();
  // Pre-index dependency lines by connected task IDs for O(1) hover lookups
  const today = getTodayISODate();
  const upcoming = addDays(today, 7);
  const taskDepMap = new Map<string, DependencyLine[]>();
  props.dependencies.forEach((dep) => {
    let fromList = taskDepMap.get(dep.fromTaskId);
    if (!fromList) {
      fromList = [];
      taskDepMap.set(dep.fromTaskId, fromList);
    }
    fromList.push(dep);

    let toList = taskDepMap.get(dep.toTaskId);
    if (!toList) {
      toList = [];
      taskDepMap.set(dep.toTaskId, toList);
    }
    toList.push(dep);
  });

  function connectedLines(taskId: string): DependencyLine[] {
    const adjacent = taskDepMap.get(taskId) || [];
    if (!adjacent.some(dep => dep.isCritical)) return adjacent;
    // Follow only driving CPM links. A parallel zero-float branch can belong to the same chain.
    const lines = new Set<DependencyLine>();
    const seen = new Set([taskId]);
    const queue = [taskId];
    while (queue.length) {
      for (const dep of taskDepMap.get(queue.pop()!) || []) {
        if (!dep.isCritical || lines.has(dep)) continue;
        lines.add(dep);
        for (const id of [dep.fromTaskId, dep.toTaskId]) {
          if (!seen.has(id)) { seen.add(id); queue.push(id); }
        }
      }
    }
    return Array.from(lines);
  }
  const bars = new Map<string, HTMLElement>();
  const highlightedTasks = new Set<HTMLElement>();
  let highlighted: SVGPathElement[] = [];
  const deactivateDeps = () => {
    for (const path of new Set([...highlighted, ...props.depPathElements.values()])) {
      path.classList.remove("is-active", "is-critical-chain");
      if (path.dataset.normalMarker) path.setAttribute("marker-end", path.dataset.normalMarker);
    }
    highlighted = [];
    for (const bar of highlightedTasks) bar.classList.remove("is-driving-task");
    highlightedTasks.clear();
  };
  const activateDeps = (taskId: string) => {
    deactivateDeps();
    for (const dep of connectedLines(taskId)) {
      const path = props.depPathElements.get(`${dep.fromTaskId}->${dep.toTaskId}`);
      if (!path) continue;
      highlighted.push(path);
      path.classList.add("is-active");
      if (dep.isCritical) {
        path.classList.add("is-critical-chain");
        for (const id of [dep.fromTaskId, dep.toTaskId]) {
          const bar = bars.get(id);
          if (bar) { highlightedTasks.add(bar); bar.classList.add("is-driving-task"); }
        }
      }
      const criticalMarker = path.ownerSVGElement?.dataset.arrowCriticalId;
      if (dep.isCritical && criticalMarker) path.setAttribute("marker-end", `url(#${criticalMarker})`);
      else if (path.dataset.activeMarker) path.setAttribute("marker-end", path.dataset.activeMarker);
    }
  };

  // Hover cards are suppressed while any button is held (drags, pans, marquee) so re-rendered
  // bars passing under the pointer do not flash cards over the area being edited.
  const showTooltip = (e: MouseEvent, item: TaskLayout) => {
    if (e.buttons) return;
    const visualColor = props.autoColorContext?.resolve(item.task, item.category.color);
    props.tooltip.show(item.task, item.category, e, item.scheduleMetrics, visualColor, labels);
  };

  props.taskLayouts.forEach((item) => {
    const resolvedColor = props.autoColorContext?.resolve(item.task, item.category.color);
    const fillColor = resolvedColor ? resolvedColor.fillColor : sanitizeCssColor(item.task.color, item.category.color);

    let baseline: HTMLElement | undefined;
    // 1. Baseline Ghost Bar
    if (item.baselineLayout && props.showBaselines) {
      const baseBar = document.createElement("div");
      baseBar.className = "jantt-baseline-bar";
      baseBar.style.left = `${item.baselineLayout.x}px`;
      baseBar.style.top = `${item.baselineLayout.y}px`;
      baseBar.style.width = `${item.baselineLayout.width}px`;
      baseBar.style.height = `${item.baselineLayout.height}px`;
      baseBar.setAttribute("data-baseline-task-id", item.task.id);
      baseBar.title = formatTimelineLabel(labels.baselineTitle, { start: item.task.baseline?.start ?? "", end: item.task.baseline?.end ?? "" });
      container.appendChild(baseBar);
      baseline = baseBar;
    }

    // 2. Milestone Diamond Pin
    const isSelected = props.controller.isSelected(item.task.id);
    const isDone = isTaskDone(item.task);
    const useMutedDone = resolvedColor ? resolvedColor.isMutedCompleted : isDone;

    if (item.isMilestone) {
      const mStone = document.createElement("div");
      mStone.className = `jantt-milestone ${useMutedDone ? "is-done" : ""} ${props.showCritical && item.isCritical ? "is-critical" : ""} ${isSelected ? "is-selected" : ""}`;
      const endDateOnly = getDatePart(item.task.end);
      if (!isDone && endDateOnly >= today && endDateOnly <= upcoming) mStone.classList.add("is-upcoming");
      mStone.style.left = `${item.x}px`;
      mStone.style.top = `${item.y}px`;
      mStone.style.width = `${item.width}px`;
      mStone.style.height = `${item.height}px`;
      mStone.style.transform = "translate(-50%, -50%) rotate(45deg)";
      mStone.style.background = useMutedDone ? DONE_BACKGROUND : fillColor;
      if (resolvedColor?.isAutoColored) mStone.dataset.autoColor = resolvedColor.strategy;
      mStone.setAttribute("data-task-id", item.task.id);
      mStone.setAttribute("tabindex", "0");
      mStone.setAttribute("role", "button");
      mStone.setAttribute("aria-label", formatTimelineLabel(labels.milestoneAria, { task: item.displayLabel, date: formatDate(item.task.start) }));

      mStone.addEventListener("focus", () => activateDeps(item.task.id));
      mStone.addEventListener("blur", deactivateDeps);
      mStone.addEventListener("pointerdown", (e) => {
        props.controller.startDrag(e, item.task, "move", mStone);
      });
      mStone.addEventListener("keydown", (e) => {
        props.controller.handleKeyDown(e, item.task);
      });
      mStone.addEventListener("mouseenter", (e) => {
        showTooltip(e, item);
        activateDeps(item.task.id);
      });
      mStone.addEventListener("mouseleave", () => {
        props.tooltip.hide();
        deactivateDeps();
      });

      // Milestone Link Port
      if (!item.task.locked && !props.readOnly) {
        const portR = document.createElement("div");
        portR.className = "jantt-link-port jantt-link-port-right";
        portR.title = labels.dragLinkPrerequisite;
        portR.addEventListener("pointerdown", (e) => {
          props.controller.startDrag(e, item.task, "link", portR);
        });
        mStone.appendChild(portR);
      }

      bars.set(item.task.id, mStone);
      barNodes.set(item.task.id, { bar: mStone, baseline, isMilestone: true });
      container.appendChild(mStone);

      if (props.showOutsideLabels) {
        const mLabel = document.createElement("div");
        mLabel.className = `jantt-milestone-label ${isDone ? "is-done" : ""} ${isSelected ? "is-selected" : ""}`.trim();
        mLabel.style.left = `${item.x + 14}px`;
        mLabel.style.top = `${item.y}px`;
        mLabel.textContent = item.displayLabel;
        mLabel.setAttribute("data-task-id", item.task.id);
        mLabel.setAttribute("role", "button");
        mLabel.setAttribute("aria-label", formatTimelineLabel(labels.milestoneAriaShort, { task: item.displayLabel }));
        mLabel.addEventListener("pointerdown", (e) => {
          props.controller.startDrag(e, item.task, "move", mStone);
        });
        mLabel.addEventListener("keydown", (e) => {
          props.controller.handleKeyDown(e, item.task);
        });
        container.appendChild(mLabel);
        barNodes.get(item.task.id)!.outsideLabel = mLabel;
      }
      return;
    }

    // 3. Standard Task Bar
    const useOutsideBarLabel = Boolean(props.showOutsideLabels && item.width < NARROW_BAR_LABEL_THRESHOLD_PX);
    const isCompactBar = item.height <= COMPACT_BAR_HEIGHT_THRESHOLD_PX;
    const bar = document.createElement("div");
    bar.className = `jantt-task-bar ${useMutedDone ? "is-done" : ""} ${item.task.locked ? "is-locked" : ""} ${props.showCritical && item.isCritical ? "is-critical" : ""} ${isSelected ? "is-selected" : ""} ${useOutsideBarLabel ? "has-outside-label" : ""} ${isCompactBar ? "is-compact-bar" : ""}`.trim();
    bar.style.left = `${item.x}px`;
    bar.style.top = `${item.y}px`;
    bar.style.width = `${item.width}px`;
    bar.style.height = `${item.height}px`;
    bar.style.background = useMutedDone ? DONE_BACKGROUND : fillColor;
    if (!useMutedDone) {
      bar.style.color = resolvedColor?.textColor ?? getReadableTextOnColor(fillColor);
    }
    if (resolvedColor?.isAutoColored) bar.dataset.autoColor = resolvedColor.strategy;
    bar.setAttribute("data-task-id", item.task.id);
    bar.setAttribute("tabindex", "0");
    bar.setAttribute("role", "button");
    // Use the visible title and badges as the accessible name. Narrow bars place their text
    // outside the button, so they need an explicit name. Dates are available as a description.
    if (useOutsideBarLabel) bar.setAttribute("aria-label", item.displayLabel);
    const durMins = item.durationMinutes ?? item.durationDays * MINUTES_PER_DAY;
    const ariaDuration =
      durMins > 0 && durMins % MINUTES_PER_DAY !== 0
        ? (item.durationLabel || `${item.durationDays} days`)
        : `${item.durationDays} days`;
    bar.setAttribute("aria-description",
      formatTimelineLabel(labels.taskBarDuration, { category: item.category.label, start: formatDate(item.task.start), end: formatDate(item.task.end), duration: ariaDuration }));

    // Progress Fill
    const progressRatio = isDone ? 1.0 : (item.task.progress ?? 0);
    const progressFill = document.createElement("div");
    progressFill.className = `jantt-task-progress ${progressRatio >= 1 ? "is-complete" : ""}`;
    progressFill.style.width = `${Math.min(progressRatio * 100, 100)}%`;

    // Inline Progress Drag Handle
    if (!item.task.locked && !props.readOnly) {
      const pHandle = document.createElement("div");
      pHandle.className = "jantt-progress-handle";
      pHandle.title = formatTimelineLabel(labels.dragProgress, { percent: Math.round(progressRatio * 100) });
      pHandle.addEventListener("pointerdown", (e) => {
        props.controller.startDrag(e, item.task, "progress", bar);
      });
      progressFill.appendChild(pHandle);
    }
    bar.appendChild(progressFill);

    // Content Text & Right-Aligned Badges (strict right alignment so long names truncate with "...")
    const content = document.createElement("div");
    content.className = "jantt-bar-content";

    const titleSpan = document.createElement("span");
    titleSpan.className = "jantt-bar-title";
    titleSpan.textContent = item.displayLabel;
    content.appendChild(titleSpan);

    const badges = document.createElement("div");
    badges.className = "jantt-bar-badges";

    if (item.task.urgent) {
      const uPill = document.createElement("span");
      uPill.className = "jantt-bar-urgent-pill is-urgent";
      uPill.textContent = labels.urgent;
      badges.appendChild(uPill);
    }

    if (props.showCritical && item.isCritical) {
      const critPill = document.createElement("span");
      critPill.className = "jantt-critical-pill";
      critPill.title = labels.criticalPillTitle;
      critPill.innerHTML = `
        <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor">
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
        </svg>
        <span>Critical</span>
      `;
      badges.appendChild(critPill);
    }

    if (item.task.assignee) {
      const assigneeInfo = resolveTaskAssignee(item.task, props.people, props.teams);
      const aAvatar = document.createElement("span");
      aAvatar.className = "jantt-task-avatar-pill";
      const avatarColor = sanitizeCssColor(assigneeInfo.avatarColor, "#1E293B");
      aAvatar.style.setProperty("--jantt-person-color", avatarColor);
      aAvatar.style.background = avatarColor;
      aAvatar.title = `${assigneeInfo.displayName}${assigneeInfo.team ? ` (${assigneeInfo.team.name})` : ""}`;
      aAvatar.textContent = assigneeInfo.initials;
      badges.appendChild(aAvatar);
    }

    if (!props.readOnly) {
      const lockBtn = document.createElement("button");
      lockBtn.className = `jantt-task-lock-btn ${item.task.locked ? "is-locked" : ""}`;
      lockBtn.title = item.task.locked ? labels.unlockTaskTitle : labels.lockTaskTitle;
      lockBtn.setAttribute("type", "button");
      lockBtn.setAttribute("aria-label", item.task.locked ? labels.unlockTask : labels.lockTask);
      lockBtn.setAttribute("aria-pressed", String(Boolean(item.task.locked)));
      // The bar itself is the keyboard target; keep the nested pointer shortcut out of the tab order.
      lockBtn.tabIndex = -1;
      lockBtn.innerHTML = item.task.locked
        ? `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>`
        : `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" opacity="0.6"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 9.9-1"></path></svg>`;

      lockBtn.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
      });
      lockBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        props.controller.toggleTaskLock(item.task.id);
      });
      badges.appendChild(lockBtn);
    }

    if (badges.childElementCount > 0) {
      content.appendChild(badges);
    }
    bar.appendChild(content);

    // Compact top-right percentage micro-badge (kept outside .jantt-bar-content so the title keeps full width)
    if (Number.isFinite(item.task.progress) && item.width >= BAR_PERCENT_MIN_WIDTH_PX && !useOutsideBarLabel) {
      const percent = document.createElement("span");
      percent.className = "jantt-bar-percent";
      percent.textContent = `${Math.round(Math.min(1, Math.max(0, progressRatio)) * 100)}%`;
      bar.appendChild(percent);
    }

    // Resize Handle & Dependency Ports
    if (!item.task.locked && !props.readOnly) {
      const handle = document.createElement("div");
      handle.className = "jantt-resize-handle";
      handle.title = labels.dragResizeDuration;
      handle.addEventListener("pointerdown", (e) => {
        props.controller.startDrag(e, item.task, "resize", bar);
      });
      bar.appendChild(handle);

      const startHandle = document.createElement("div");
      startHandle.className = "jantt-resize-handle is-start";
      startHandle.title = labels.dragChangeStart;
      startHandle.addEventListener("pointerdown", (e) => {
        props.controller.startDrag(e, item.task, "resize", bar);
      });
      bar.appendChild(startHandle);

      const portL = document.createElement("div");
      portL.className = "jantt-link-port jantt-link-port-left";
      portL.title = labels.dragCreateDependency;
      portL.addEventListener("pointerdown", (e) => props.controller.startDrag(e, item.task, "link", portL));
      bar.appendChild(portL);

      const portR = document.createElement("div");
      portR.className = "jantt-link-port jantt-link-port-right";
      portR.title = labels.dragWireLinkPrerequisite;
      portR.addEventListener("pointerdown", (e) => {
        props.controller.startDrag(e, item.task, "link", portR);
      });
      bar.appendChild(portR);
    }

    // Pointer events
    bar.addEventListener("focus", () => activateDeps(item.task.id));
    bar.addEventListener("blur", deactivateDeps);
    bar.addEventListener("pointerdown", (e) => {
      const target = e.target as HTMLElement;
      if (
        target.classList.contains("jantt-resize-handle") ||
        target.classList.contains("jantt-progress-handle") ||
        target.classList.contains("jantt-link-port")
      ) {
        return;
      }
      props.controller.startDrag(e, item.task, "move", bar);
    });

    bar.addEventListener("keydown", (e) => {
      props.controller.handleKeyDown(e, item.task);
    });

    // Hover Tooltip & Dependency Highlight Wire Sync
    bar.addEventListener("mouseenter", (e) => {
      showTooltip(e, item);
      activateDeps(item.task.id);
    });

    bar.addEventListener("mouseleave", () => {
      props.tooltip.hide();
      deactivateDeps();
    });

    bars.set(item.task.id, bar);
    barNodes.set(item.task.id, { bar, baseline, isMilestone: false });
    container.appendChild(bar);

    if (useOutsideBarLabel) {
      const outsideLabel = document.createElement("div");
      outsideLabel.className = `jantt-bar-outside-label ${isDone ? "is-done" : ""} ${isSelected ? "is-selected" : ""}`.trim();
      outsideLabel.style.left = `${item.x + item.width + 8}px`;
      outsideLabel.style.top = `${item.y + item.height / 2}px`;
      outsideLabel.textContent = item.displayLabel;
      outsideLabel.setAttribute("data-task-id", item.task.id);
      outsideLabel.setAttribute("role", "button");
      outsideLabel.setAttribute("aria-label", item.displayLabel);
      outsideLabel.addEventListener("pointerdown", (e) => {
        props.controller.startDrag(e, item.task, "move", bar);
      });
      outsideLabel.addEventListener("keydown", (e) => {
        props.controller.handleKeyDown(e, item.task);
      });
      container.appendChild(outsideLabel);
      barNodes.get(item.task.id)!.outsideLabel = outsideLabel;
    }
  });
  return { barNodes };
}
