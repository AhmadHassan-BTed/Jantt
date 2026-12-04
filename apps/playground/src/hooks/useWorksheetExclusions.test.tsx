// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UNASSIGNED_PERSON_KEY, UNCATEGORIZED_CATEGORY_KEY, type JanttData } from "@jantt/core";
import { PROJECT_SCOPED_KEY_PREFIXES, STORAGE_KEYS } from "../constants";
import { storageService } from "../services/storage";
import { TaskQueryPipeline } from "../services/query";
import { purgeProjectStorage } from "../utils";
import { useDateFilter } from "./useDateFilter";
import { useTaskActions } from "./useTaskActions";
import { attributeFilterStorageKey, useWorksheetAttributeFilter } from "./useWorksheetAttributeFilter";
import { exclusionsStorageKey, useWorksheetExclusions } from "./useWorksheetExclusions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useWorksheetAttributeFilter & useWorksheetExclusions + TaskQueryPipeline", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("persists positive attributes and exclusions per worksheet, defaults exclusions to Hide, and prunes stale keys", () => {
    const planA: JanttData = {
      categories: {
        eng: { label: "Engineering", color: "#0EA5E9" },
        qa: { label: "QA", color: "#10B981" }
      },
      people: [
        { id: "alice", name: "Alice" },
        { id: "bob", name: "Bob" }
      ],
      tasks: [
        {
          id: "a1",
          label: "Build API",
          category: "eng",
          status: "in-progress",
          priority: "urgent",
          assignee: "alice",
          tags: ["backend"],
          phase: "Phase 1",
          fields: { team: "Platform" },
          start: "2026-09-01",
          end: "2026-09-04"
        },
        {
          id: "a2",
          label: "QA Check",
          category: "qa",
          status: "completed",
          assignee: "bob",
          milestone: true,
          tags: ["e2e"],
          phase: "Phase 2",
          fields: { team: "QA" },
          start: "2026-09-05",
          end: "2026-09-06"
        }
      ]
    };

    const planB: JanttData = {
      categories: { ops: { label: "Ops", color: "#8B5CF6" } },
      tasks: [{ id: "b1", label: "Deploy", category: "ops", status: "blocked", start: "2026-09-01", end: "2026-09-02" }]
    };

    const sheets: Record<string, JanttData> = { "sheet-a": planA, "sheet-b": planB };
    let attrHook!: ReturnType<typeof useWorksheetAttributeFilter>;
    let exclHook!: ReturnType<typeof useWorksheetExclusions>;

    function Harness({ projectId, overrideData }: { projectId: string; overrideData?: JanttData }) {
      const data = overrideData ?? sheets[projectId];
      attrHook = useWorksheetAttributeFilter(projectId, data);
      exclHook = useWorksheetExclusions(
        projectId,
        data,
        (data.people || []).map((p) => ({ id: p.id, name: p.name, initials: p.name.slice(0, 2), avatarColor: "#0EA5E9" })) as any,
        [],
        attrHook.attributeSummary
      );
      return null;
    }

    const root = createRoot(document.createElement("div"));
    act(() => root.render(<Harness projectId="sheet-a" />));

    // Exclusions default to "hide"
    expect(exclHook.exclusionBehavior).toBe("hide");
    expect(exclHook.isExclusionActive).toBe(false);
    expect(attrHook.isAttributeFiltering).toBe(false);

    // Apply positive attribute filters & negative exclusions on sheet-a
    act(() => {
      attrHook.toggleStatusFilter("in-progress");
      attrHook.toggleTagFilter("backend");
      attrHook.toggleCustomFieldValueFilter("team", "Platform");
      exclHook.toggleExcludedCategory("qa");
      exclHook.toggleExcludedFlag("milestone");
      exclHook.setExclusionBehavior("dim");
    });

    expect(attrHook.activeAttributeRuleCount).toBe(3);
    expect(exclHook.activeExclusionCount).toBe(2);
    expect(exclHook.exclusionBehavior).toBe("dim");
    expect(storageService.getItem(STORAGE_KEYS.EXCLUSION_BEHAVIOR)).toBe("dim");
    expect(storageService.getItem(attributeFilterStorageKey("sheet-a"))).toBeTruthy();
    expect(storageService.getItem(exclusionsStorageKey("sheet-a"))).toBeTruthy();

    // Switching to sheet-b isolates rules while preserving global Hide/Dim mode
    act(() => root.render(<Harness projectId="sheet-b" />));
    expect(attrHook.isAttributeFiltering).toBe(false);
    expect(exclHook.isExclusionActive).toBe(false);
    expect(exclHook.exclusionBehavior).toBe("dim");

    act(() => {
      exclHook.toggleExcludedStatus("blocked");
    });
    expect(exclHook.exclusions.attributes.statuses).toEqual(["blocked"]);

    // Switching back to sheet-a restores sheet-a rules
    act(() => root.render(<Harness projectId="sheet-a" />));
    expect(attrHook.attributeFilter.statuses).toEqual(["in-progress"]);
    expect(exclHook.exclusions.categories).toEqual(["qa"]);
    expect(exclHook.exclusions.attributes.flags).toEqual(["milestone"]);

    // Shrinking sheet-a removes stale plan-specific custom fields / tags / categories cleanly while keeping built-in schema flags
    const shrunkA: JanttData = {
      categories: { eng: { label: "Engineering", color: "#0EA5E9" } },
      tasks: [{ id: "a1", label: "Build API", category: "eng", status: "in-progress", start: "2026-09-01", end: "2026-09-04" }]
    };
    act(() => root.render(<Harness projectId="sheet-a" overrideData={shrunkA} />));
    expect(exclHook.exclusions.categories).toEqual([]);
    expect(exclHook.exclusions.attributes.flags).toEqual(["milestone"]);
    expect(attrHook.attributeFilter.customFields).toEqual([]);
    expect(attrHook.attributeFilter.tags).toEqual([]);

    // Purging sheet-b cleans both storage keys
    purgeProjectStorage("sheet-b");
    expect(localStorage.getItem(`${PROJECT_SCOPED_KEY_PREFIXES.ATTRIBUTE_FILTER}sheet-b`)).toBeNull();
    expect(localStorage.getItem(`${PROJECT_SCOPED_KEY_PREFIXES.EXCLUSIONS}sheet-b`)).toBeNull();

    act(() => root.unmount());
  });

  it("evaluates TaskQueryPipeline across AttributeFilterStage and ExclusionFilterStage with Exclude precedence", () => {
    const pipeline = TaskQueryPipeline.createDefault();
    const tasks: JanttData["tasks"] = [
      { id: "t1", label: "Core Urgent", category: "eng", status: "in-progress", priority: "urgent", assignee: "alice", fields: { env: "prod" }, start: "2026-09-01", end: "2026-09-03" },
      { id: "t2", label: "Ops Urgent Excluded", category: "ops", status: "in-progress", priority: "urgent", assignee: "alice", fields: { env: "prod" }, start: "2026-09-01", end: "2026-09-03" },
      { id: "t3", label: "Unassigned Urgent", category: "eng", status: "in-progress", priority: "urgent", start: "2026-09-01", end: "2026-09-03" },
      { id: "t4", label: "Uncategorized Low", category: "", status: "completed", priority: "low", start: "2026-09-01", end: "2026-09-03" }
    ];

    const res = pipeline.filter(tasks, {
      dateFilterMode: "all",
      completedFilterMode: "show",
      selectedPersonFilter: "all",
      attributeFilter: {
        priorities: ["urgent"],
        customFields: [{ key: "env", values: ["prod"] }]
      },
      exclusions: {
        categories: ["ops", UNCATEGORIZED_CATEGORY_KEY],
        assignees: [UNASSIGNED_PERSON_KEY]
      },
      effectivePeople: [{ id: "alice", name: "Alice", initials: "AL", avatarColor: "#0EA5E9" }] as any,
      teams: []
    });

    // t2 excluded by category=ops; t3 filtered out by lacking env=prod AND excluded by unassigned; t4 excluded + fails priority
    expect(res.map((t) => t.id)).toEqual(["t1"]);

    // Including Unassigned positively shows only t3, but excluding Unassigned overrides Include -> empty
    const onlyUnassigned = pipeline.filter(tasks, {
      dateFilterMode: "all",
      completedFilterMode: "show",
      selectedPersonFilter: UNASSIGNED_PERSON_KEY,
      effectivePeople: [{ id: "alice", name: "Alice", initials: "AL", avatarColor: "#0EA5E9" }] as any,
      teams: []
    });
    expect(onlyUnassigned.map((t) => t.id)).toEqual(["t3", "t4"]);

    const conflictUnassigned = pipeline.filter(tasks, {
      dateFilterMode: "all",
      completedFilterMode: "show",
      selectedPersonFilter: UNASSIGNED_PERSON_KEY,
      exclusions: { assignees: [UNASSIGNED_PERSON_KEY] },
      effectivePeople: [{ id: "alice", name: "Alice", initials: "AL", avatarColor: "#0EA5E9" }] as any,
      teams: []
    });
    expect(conflictUnassigned).toEqual([]);

    // Timed boundary tasks match inclusive range end date
    const timedBoundaryTask: JanttData["tasks"] = [
      { id: "tb1", label: "Timed End", category: "eng", start: "2026-09-10T09:00", end: "2026-09-10T17:00" }
    ];
    const timedMatch = pipeline.filter(timedBoundaryTask, {
      dateFilterMode: "range",
      dateFilterRangeStart: "2026-09-01",
      dateFilterRangeEnd: "2026-09-10",
      completedFilterMode: "show",
      selectedPersonFilter: "all",
      effectivePeople: [],
      teams: []
    });
    expect(timedMatch.map((t) => t.id)).toEqual(["tb1"]);
  });

  it("exposes accurate dateFilterActiveSummary, excludedTasksCount, teamId unassigned handling, and Dim vs Hide in useDateFilter", () => {
    const plan: JanttData = {
      categories: {
        eng: { label: "Engineering", color: "#0EA5E9" },
        ops: { label: "Ops", color: "#10B981" }
      },
      teams: [{ id: "platform", name: "Platform" }],
      people: [{ id: "bob", name: "Bob" }],
      tasks: [
        { id: "t1", label: "Team Owned", category: "eng", teamId: "platform", status: "in-progress", start: "2026-10-01", end: "2026-10-05" },
        { id: "t2", label: "Ops Item", category: "ops", assignee: "bob", status: "blocked", start: "2026-10-01", end: "2026-10-05" },
        { id: "t3", label: "Truly Unassigned", category: "eng", status: "not-started", start: "2026-10-01", end: "2026-10-05" }
      ]
    };

    let df!: ReturnType<typeof useDateFilter>;
    let excl!: ReturnType<typeof useWorksheetExclusions>;

    function DateFilterHarness() {
      excl = useWorksheetExclusions(
        "df-sheet",
        plan,
        [{ id: "bob", name: "Bob", initials: "BO", avatarColor: "#0EA5E9" }] as any,
        plan.teams || []
      );
      df = useDateFilter({
        initialMode: "all",
        parsedData: plan,
        activeView: "gantt",
        exclusions: excl.exclusions,
        exclusionBehavior: excl.exclusionBehavior,
        effectivePeople: [{ id: "bob", name: "Bob", initials: "BO", avatarColor: "#0EA5E9" }] as any,
        teams: plan.teams || []
      });
      return null;
    }

    const root = createRoot(document.createElement("div"));
    act(() => root.render(<DateFilterHarness />));

    expect(df.dateFilterActiveSummary).toBeNull();
    expect(df.ganttFilteredTasks.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);

    // Excluding __unassigned__ excludes ONLY t3 (t1 has teamId="platform")
    act(() => {
      excl.toggleExcludedAssignee(UNASSIGNED_PERSON_KEY);
    });
    expect(df.excludedTasksCount).toBe(1);
    expect(df.dateFilterActiveSummary?.label).toContain("1 Excluded");
    expect(df.dateFilterActiveSummary?.countText).toBe("2 of 3 tasks active");
    expect(df.ganttFilteredTasks.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(df.dimmedTaskIds.size).toBe(0);

    // Switch Exclusions to Dim in Context -> all 3 tasks stay in ganttFilteredTasks, t3 is dimmed
    act(() => {
      excl.setExclusionBehavior("dim");
    });
    expect(df.ganttFilteredTasks.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    expect(Array.from(df.dimmedTaskIds)).toEqual(["t3"]);
    expect(df.isTaskDimmed(plan.tasks[2])).toBe(true);
    expect(df.getTaskExclusionReason(plan.tasks[2])).toBe("Excluded: Assignee");

    act(() => root.unmount());
  });

  it("supports positive overdue dateFilterMode and warns/places smartly when createTask is hidden by filters", () => {
    const plan: JanttData = {
      categories: {
        core: { label: "Core", color: "#0EA5E9" },
        design: { label: "Design", color: "#EC4899" }
      },
      tasks: [
        { id: "old", label: "Past Due", category: "core", status: "in-progress", start: "2020-01-01", end: "2020-01-05" },
        { id: "future", label: "Future Task", category: "design", status: "not-started", start: "2099-01-01", end: "2099-01-05" },
        { id: "done", label: "Past Done", category: "design", status: "completed", progress: 1, start: "2020-01-01", end: "2020-01-05" }
      ]
    };

    const overdueOnly = TaskQueryPipeline.createDefault().filter(plan.tasks, {
      dateFilterMode: "overdue",
      completedFilterMode: "show",
      selectedPersonFilter: "all",
      effectivePeople: [],
      teams: []
    });
    expect(overdueOnly.map((t) => t.id)).toEqual(["old"]);

    const commits: JanttData[] = [];
    const showToast = vi.fn();
    let actions!: ReturnType<typeof useTaskActions>;

    function TaskActionHarness() {
      actions = useTaskActions({
        parsedData: plan,
        setParsedData: vi.fn(),
        setJsonText: vi.fn(),
        setValidationResult: vi.fn(),
        dateFilterMode: "overdue",
        dateFilterBehavior: "hide",
        isTaskMatchingDateFilter: () => false,
        effectivePeople: [],
        teams: [],
        initialKanbanSort: [],
        autoCascade: false,
        activeCategories: ["design"],
        excludedCategories: ["core"],
        isTaskHidden: () => true,
        showToast,
        handleChartCommit: (next) => commits.push(next)
      });
      return null;
    }

    const root = createRoot(document.createElement("div"));
    act(() => root.render(<TaskActionHarness />));
    act(() => actions.createTask({ title: "New Hidden Design Task", start: "2099-02-01", milestone: false }));

    expect(commits).toHaveLength(1);
    const created = commits[0].tasks.find((t) => t.label === "New Hidden Design Task");
    expect(created?.category).toBe("design");
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ key: "rules.createHidden", params: { task: "New Hidden Design Task" } }));

    act(() => root.unmount());
  });
});
