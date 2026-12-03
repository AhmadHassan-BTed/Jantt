// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { Jantt } from "../../react/src/Jantt";
import { ViewportCoordinator } from "../src/rendering/viewport-coordinator";
import {
  NO_PRIORITY_KEY,
  UNASSIGNED_PERSON_KEY,
  UNCATEGORIZED_CATEGORY_KEY,
  collectPlanAttributes,
  compileTaskFilterEvaluator,
  countActiveAttributeRules,
  countActiveExclusionRules,
  isTaskInDateScope,
  isTaskMatchingAssignees,
  matchesTaskFlag,
  normalizeTaskAttributeFilter,
  normalizeTaskDateScope,
  normalizeTaskExclusions,
  renderJantt,
  type JanttData,
  type JanttInstance,
  type Person,
  type Task,
  type Team,
  type ViewportOptions
} from "../src/index";

function makeTask(partial: Partial<Task> & { id: string }): Task {
  return {
    category: "core",
    start: "2026-10-05",
    end: "2026-10-09",
    label: partial.id,
    ...partial
  };
}

const people: Person[] = [
  { id: "alice", name: "Alice Chen", username: "@alice", email: "alice@acme.dev", teamId: "platform" },
  { id: "bob", name: "Bob Ortiz", username: "@bob", email: "bob@acme.dev", teamId: "platform" },
  { id: "carol", name: "Carol Wu", username: "@carol", email: "carol@acme.dev", teamId: "sec" }
];

const teams: Team[] = [
  { id: "platform", name: "Platform" },
  { id: "sec", name: "Security" }
];

describe("Core Task Attribute Filtering & Negative Exclusions", () => {
  it("normalizes inputs safely and blocks prototype-pollution keys", () => {
    const normalized = normalizeTaskAttributeFilter({
      statuses: ["IN-PROGRESS", "in-progress", "  blocked  "],
      priorities: ["HIGH", "none", NO_PRIORITY_KEY],
      flags: ["milestone", "invalid-flag" as any, "critical", "milestone"],
      tags: ["Backend", "backend", "API"],
      phases: ["Phase 1", "phase 1"],
      customFields: [
        { key: "__proto__", values: ["bad"] },
        { key: "constructor", values: ["bad"] },
        { key: "prototype", values: ["bad"] },
        { key: "team", values: ["Platform", "platform", "SecOps"] }
      ]
    });

    expect(normalized.statuses).toEqual(["in-progress", "blocked"]);
    expect(normalized.priorities).toEqual(["high", NO_PRIORITY_KEY]);
    expect(normalized.flags).toEqual(["milestone", "critical"]);
    expect(normalized.tags).toEqual(["Backend", "API"]);
    expect(normalized.phases).toEqual(["Phase 1"]);
    expect(normalized.customFields).toEqual([{ key: "team", values: ["Platform", "SecOps"] }]);
    expect(countActiveAttributeRules(normalized)).toBe(11);

    const ex = normalizeTaskExclusions({
      categories: ["ops", "qa"],
      assignees: ["all", "sort:assignee", "alice", UNASSIGNED_PERSON_KEY],
      attributes: { statuses: ["completed"] },
      dateScope: { mode: "today" }
    });
    expect(ex.categories).toEqual(["ops", "qa"]);
    expect(ex.assignees).toEqual(["alice", UNASSIGNED_PERSON_KEY]);
    expect(countActiveExclusionRules(ex)).toBe(6);

    const polluted = JSON.parse('{"tasks":[{"id":"t1","category":"core","start":"2026-10-01","end":"2026-10-02","fields":{"__proto__":"evil","env":"prod"}}]}') as JanttData;
    const summary = collectPlanAttributes(polluted.tasks);
    expect(summary.customFields.map((cf) => cf.key)).toEqual(["env"]);
  });

  it("evaluates boolean algebra (OR within dimension, AND across include dimensions, OR across exclusions, Exclude wins)", () => {
    const tMatch = makeTask({
      id: "t1",
      status: "in-progress",
      priority: "urgent",
      tags: ["api", "v2"],
      phase: "Phase 2",
      milestone: true,
      fields: { team: "Platform", env: "prod" }
    });
    const tWrongPriority = makeTask({
      id: "t2",
      status: "in-progress",
      priority: "low",
      tags: ["api"],
      phase: "Phase 2",
      milestone: true,
      fields: { team: "Platform", env: "prod" }
    });
    const tExcludedByCat = makeTask({
      id: "t3",
      category: "ops",
      status: "blocked",
      priority: "high",
      tags: ["api"],
      phase: "Phase 2",
      milestone: true,
      fields: { team: "Platform", env: "prod" }
    });
    const tExcludedByOverlapStatus = makeTask({
      id: "t4",
      category: "core",
      status: "blocked",
      priority: "urgent",
      tags: ["api"],
      phase: "Phase 2",
      milestone: true,
      fields: { team: "Platform", env: "prod" }
    });

    const evaluator = compileTaskFilterEvaluator({
      includeAttributes: {
        statuses: ["in-progress", "blocked"],
        priorities: ["urgent", "high"],
        flags: ["milestone"],
        tags: ["api"],
        phases: ["phase 2"],
        customFields: [{ key: "team", values: ["platform"] }, { key: "env", values: [] }]
      },
      exclusions: {
        categories: ["ops"],
        attributes: { statuses: ["blocked"] }
      }
    });

    expect(evaluator.passes(tMatch)).toBe(true);
    expect(evaluator.passes(tWrongPriority)).toBe(false);
    expect(evaluator.isExcluded(tExcludedByCat)).toBe(true);
    expect(evaluator.getExclusionMatch(tExcludedByCat)?.label).toBe("Excluded: Category");
    expect(evaluator.isExcluded(tExcludedByOverlapStatus)).toBe(true);
    expect(evaluator.getExclusionMatch(tExcludedByOverlapStatus)?.label).toBe("Excluded: Status");

    // Overlapping same task satisfies every include criterion AND an exclusion criterion -> Exclude wins
    const overlappingEvaluator = compileTaskFilterEvaluator({
      includeAttributes: { statuses: ["blocked"], priorities: ["urgent"] },
      exclusions: { attributes: { statuses: ["blocked"] } }
    });
    expect(overlappingEvaluator.matchesIncludeAttributes(tExcludedByOverlapStatus)).toBe(true);
    expect(overlappingEvaluator.isExcluded(tExcludedByOverlapStatus)).toBe(true);
    expect(overlappingEvaluator.passes(tExcludedByOverlapStatus)).toBe(false);
  });

  it("reconciles done-by-progress status, priority=none, critical fallback, and cross-category dependencies", () => {
    const doneByProgress = makeTask({ id: "done-prog", status: "in-progress", progress: 1, priority: "none", critical: true });
    const summary = collectPlanAttributes([doneByProgress]);
    expect(summary.statuses.find((s) => s.id === "completed")?.count).toBe(1);
    expect(summary.statuses.find((s) => s.id === "in-progress")?.count).toBe(0);
    expect(summary.priorities.find((p) => p.id === NO_PRIORITY_KEY)?.count).toBe(1);

    const evalStale = compileTaskFilterEvaluator({
      includeAttributes: { statuses: ["in-progress"] }
    });
    expect(evalStale.passes(doneByProgress)).toBe(false);

    const evalCompleted = compileTaskFilterEvaluator({
      includeAttributes: { statuses: ["completed"], priorities: [NO_PRIORITY_KEY], flags: ["critical"] }
    });
    expect(evalCompleted.passes(doneByProgress)).toBe(true);

    // Cross-category dependency: core task depends on ops task; filtering to core still keeps has-dependencies
    const depPlan: Task[] = [
      makeTask({ id: "ops1", category: "ops" }),
      makeTask({ id: "core1", category: "core", dependsOn: ["ops1"] })
    ];
    const filtered = ViewportCoordinator.filterDisplayTasks(
      depPlan,
      "",
      null,
      {},
      ["core"],
      { attributeFilter: normalizeTaskAttributeFilter({ flags: ["has-dependencies"] }) }
    );
    expect(filtered.map((t) => t.id)).toEqual(["core1"]);
  });

  it("matches all 7 task flags accurately including critical path, baseline, dependencies, and unassigned", () => {
    const criticalIds = new Set(["crit-task"]);
    const knownIds = new Set(["dep-target"]);

    const tComplex = makeTask({
      id: "crit-task",
      milestone: true,
      locked: true,
      urgent: true,
      baseline: { start: "2026-10-01", end: "2026-10-04" },
      dependsOn: ["dep-target"],
      assignee: "",
      teamId: ""
    });
    const tTeamOnly = makeTask({
      id: "team-task",
      teamId: "platform"
    });
    const tNoTeam = makeTask({
      id: "unassigned-task"
    });

    expect(matchesTaskFlag(tComplex, "milestone", criticalIds, knownIds)).toBe(true);
    expect(matchesTaskFlag(tComplex, "locked", criticalIds, knownIds)).toBe(true);
    expect(matchesTaskFlag(tComplex, "urgent", criticalIds, knownIds)).toBe(true);
    expect(matchesTaskFlag(tComplex, "has-baseline", criticalIds, knownIds)).toBe(true);
    expect(matchesTaskFlag(tComplex, "has-dependencies", criticalIds, knownIds)).toBe(true);
    expect(matchesTaskFlag(tComplex, "unassigned", criticalIds, knownIds)).toBe(true);
    expect(matchesTaskFlag(tComplex, "critical", criticalIds, knownIds)).toBe(true);

    expect(matchesTaskFlag(tTeamOnly, "unassigned", criticalIds, knownIds)).toBe(false);
    expect(matchesTaskFlag(tTeamOnly, "critical", criticalIds, knownIds)).toBe(false);
    expect(matchesTaskFlag(tNoTeam, "unassigned", criticalIds, knownIds)).toBe(true);
  });

  it("matches people, teams, @usernames, multi-assignees[], and __unassigned__", () => {
    const aliceTask = makeTask({ id: "a", assignee: "alice" });
    const handleTask = makeTask({ id: "h", assignee: "@Alice" });
    const multiTask = makeTask({ id: "m", assignees: ["Bob Ortiz", "Carol Wu"] });
    const teamTask = makeTask({ id: "tm", teamId: "platform" });
    const carolTask = makeTask({ id: "c", assignee: "Carol Wu" });
    const unTask = makeTask({ id: "u" });

    expect(isTaskMatchingAssignees(aliceTask, ["team:platform"], people, teams)).toBe(true);
    expect(isTaskMatchingAssignees(handleTask, ["alice"], people, teams)).toBe(true);
    expect(isTaskMatchingAssignees(handleTask, ["team:platform"], people, teams)).toBe(true);
    expect(isTaskMatchingAssignees(multiTask, ["bob"], people, teams)).toBe(true);
    expect(isTaskMatchingAssignees(multiTask, ["team:sec"], people, teams)).toBe(true);
    expect(isTaskMatchingAssignees(teamTask, ["team:platform"], people, teams)).toBe(true);
    expect(isTaskMatchingAssignees(carolTask, ["team:platform"], people, teams)).toBe(false);
    expect(isTaskMatchingAssignees(unTask, [UNASSIGNED_PERSON_KEY], people, teams)).toBe(true);
    expect(isTaskMatchingAssignees(aliceTask, [UNASSIGNED_PERSON_KEY], people, teams)).toBe(false);
    expect(isTaskMatchingAssignees(teamTask, [UNASSIGNED_PERSON_KEY], people, teams)).toBe(false);
    expect(isTaskMatchingAssignees(multiTask, [UNASSIGNED_PERSON_KEY], people, teams)).toBe(false);
  });

  it("evaluates date scope exclusions across today, week, overdue, single date, range, and timed boundary tasks", () => {
    const now = new Date(2026, 9, 7, 12, 0, 0); // Wed Oct 7, 2026 (week Oct 5 - Oct 11)
    const wedTask = makeTask({ id: "wed", start: "2026-10-07", end: "2026-10-08" });
    const wkTimedBoundary = makeTask({ id: "wk-timed", start: "2026-10-11T09:00", end: "2026-10-11T17:00" });
    const overdueTask = makeTask({ id: "od", start: "2026-10-01", end: "2026-10-05", status: "in-progress" });
    const donePastTask = makeTask({ id: "dp", start: "2026-10-01", end: "2026-10-05", status: "completed" });
    const nextMonthTask = makeTask({ id: "nm", start: "2026-11-01", end: "2026-11-05" });

    expect(isTaskInDateScope(wedTask, normalizeTaskDateScope({ mode: "today" }), now)).toBe(true);
    expect(isTaskInDateScope(wkTimedBoundary, normalizeTaskDateScope({ mode: "today" }), now)).toBe(false);
    expect(isTaskInDateScope(wkTimedBoundary, normalizeTaskDateScope({ mode: "week" }), now)).toBe(true);
    expect(isTaskInDateScope(nextMonthTask, normalizeTaskDateScope({ mode: "week" }), now)).toBe(false);
    expect(isTaskInDateScope(overdueTask, normalizeTaskDateScope({ mode: "overdue" }), now)).toBe(true);
    expect(isTaskInDateScope(donePastTask, normalizeTaskDateScope({ mode: "overdue" }), now)).toBe(false);
    expect(isTaskInDateScope(wedTask, normalizeTaskDateScope({ mode: "date", date: "2026-10-07" }), now)).toBe(true);
    expect(isTaskInDateScope(wkTimedBoundary, normalizeTaskDateScope({ mode: "date", date: "2026-10-11" }), now)).toBe(true);
    expect(
      isTaskInDateScope(wkTimedBoundary, normalizeTaskDateScope({ mode: "range", rangeStart: "2026-10-08", rangeEnd: "2026-10-11" }), now)
    ).toBe(true);
    expect(
      isTaskInDateScope(nextMonthTask, normalizeTaskDateScope({ mode: "range", rangeStart: "2026-10-08", rangeEnd: "2026-10-11" }), now)
    ).toBe(false);
  });

  it("includes only tasks active at or after the date scope starts", () => {
    const now = new Date(2026, 10, 30, 12);
    const endsAtMidnight = makeTask({ start: "2026-11-29T23:00", end: "2026-11-30T00:00" });
    const endsAfterMidnight = { ...endsAtMidnight, end: "2026-11-30T00:01" };
    const allDay = makeTask({ start: "2026-11-29", end: "2026-11-30" });
    const milestone = makeTask({ start: "2026-11-30T00:00", end: "2026-11-30T00:00", milestone: true });
    const scopes = [
      { mode: "today" },
      { mode: "week" },
      { mode: "date", date: "2026-11-30" },
      { mode: "range", rangeStart: "2026-11-30", rangeEnd: "2026-11-30" },
      { mode: "range", rangeStart: "2026-11-30" },
    ] as const;

    for (const scope of scopes) {
      expect(isTaskInDateScope(endsAtMidnight, scope, now), scope.mode).toBe(false);
      expect(isTaskInDateScope(endsAfterMidnight, scope, now), scope.mode).toBe(true);
      expect(isTaskInDateScope(allDay, scope, now), scope.mode).toBe(true);
      expect(isTaskInDateScope(milestone, scope, now), scope.mode).toBe(true);
    }
  });

  it("collects plan attributes accurately including priorities, flags, tags, phases, and customFields", () => {
    const plan: JanttData = {
      tasks: [
        makeTask({ id: "1", status: "completed", priority: "urgent", milestone: true, tags: ["api", "sec"], phase: "Alpha", fields: { team: "SecOps", zeroVal: 0 } }),
        makeTask({ id: "2", status: "in-progress", tags: ["api"], phase: "Beta", fields: { team: "Platform", boolVal: false }, dependsOn: ["1"] }),
        makeTask({ id: "3", status: "not-started", priority: "low", assignee: "alice" })
      ]
    };
    const summary = collectPlanAttributes(plan.tasks, new Set(["1"]));
    expect(summary.statuses.find((s) => s.id === "completed")?.count).toBe(1);
    expect(summary.priorities.find((p) => p.id === "urgent")?.count).toBe(1);
    expect(summary.priorities.find((p) => p.id === NO_PRIORITY_KEY)?.count).toBe(1);
    expect(summary.flags.find((f) => f.id === "critical")?.count).toBe(1);
    expect(summary.flags.find((f) => f.id === "milestone")?.count).toBe(1);
    expect(summary.flags.find((f) => f.id === "has-dependencies")?.count).toBe(1);
    expect(summary.flags.find((f) => f.id === "unassigned")?.count).toBe(2);
    expect(summary.tags).toEqual([
      { tag: "api", count: 2 },
      { tag: "sec", count: 1 }
    ]);
    expect(summary.phases).toEqual([
      { phase: "Alpha", count: 1 },
      { phase: "Beta", count: 1 }
    ]);
    expect(summary.customFields.find((f) => f.key === "team")).toEqual({
      key: "team",
      count: 2,
      values: [
        { value: "Platform", count: 1 },
        { value: "SecOps", count: 1 }
      ]
    });
    expect(summary.customFields.find((f) => f.key === "zeroVal")?.values).toEqual([{ value: "0", count: 1 }]);
    expect(summary.customFields.find((f) => f.key === "boolVal")?.values).toEqual([{ value: "false", count: 1 }]);
  });

  it("filters rendered rows dynamically in @jantt/core renderJantt and @jantt/react <Jantt />", () => {
    const host = document.createElement("div");
    host.style.width = "960px";
    host.style.height = "420px";
    document.body.appendChild(host);

    const plan: JanttData = {
      categories: {
        core: { label: "Core", color: "#0EA5E9" },
        ops: { label: "Ops", color: "#10B981" }
      },
      tasks: [
        makeTask({ id: "t1", label: "API Build", category: "core", status: "in-progress", priority: "high", fields: { team: "Platform" } }),
        makeTask({ id: "t2", label: "Deploy Check", category: "ops", status: "in-progress", priority: "urgent", milestone: true }),
        makeTask({ id: "t3", label: "Schema Done", category: "core", status: "completed", priority: "low" }),
        makeTask({ id: "t4", label: "Uncategorized Item", category: "", status: "blocked" })
      ]
    };

    const instance = renderJantt(host, plan, {
      showToolbar: false,
      viewport: { dayWidth: 30, rowHeight: 40, rowHeightMode: "custom" }
    });
    const rowIds = () =>
      Array.from(host.querySelectorAll<HTMLElement>(".jantt-label-row[data-row-id]")).map((el) => el.dataset.rowId!);

    try {
      expect(rowIds()).toEqual(["t1", "t2", "t3", "t4"]);

      // Positive attribute filter: only in-progress tasks
      instance.setAttributeFilter({ statuses: ["in-progress"] });
      expect(rowIds()).toEqual(["t1", "t2"]);

      // Exclude ops category -> ops task removed even though status=in-progress matches include
      instance.setExclusions({ categories: ["ops"] });
      expect(rowIds()).toEqual(["t1"]);

      // Clear positive attribute filter -> t3 & t4 come back while ops remains excluded
      instance.setAttributeFilter(null);
      expect(rowIds()).toEqual(["t1", "t3", "t4"]);

      // Exclude uncategorized
      instance.setExclusions({ categories: [UNCATEGORIZED_CATEGORY_KEY] });
      expect(rowIds()).toEqual(["t1", "t2", "t3"]);

      // Clear exclusions
      instance.setExclusions(null);
      expect(rowIds()).toEqual(["t1", "t2", "t3", "t4"]);
    } finally {
      instance.destroy();
      host.remove();
    }

    // Controlled <Jantt /> React wrapper test
    const reactHost = document.createElement("div");
    reactHost.style.width = "960px";
    reactHost.style.height = "420px";
    document.body.appendChild(reactHost);
    const root = createRoot(reactHost);
    const getReactRowIds = () =>
      Array.from(reactHost.querySelectorAll<HTMLElement>(".jantt-label-row[data-row-id]")).map((el) => el.dataset.rowId!);

    let lastVp: ViewportOptions = {};
    const mountedRef: { current: JanttInstance | null } = { current: null };
    try {
      act(() =>
        root.render(
          <Jantt
            data={plan}
            showToolbar={false}
            onInstance={(inst) => {
              mountedRef.current = inst;
            }}
            onViewportChange={(vp) => {
              lastVp = vp;
            }}
            viewport={{
              dayWidth: 30,
              rowHeight: 40,
              rowHeightMode: "custom",
              attributeFilter: { statuses: ["in-progress"] },
              exclusions: { attributes: { flags: ["milestone"] } }
            }}
          />
        )
      );
      expect(getReactRowIds()).toEqual(["t1"]);

      act(() =>
        root.render(
          <Jantt
            data={plan}
            showToolbar={false}
            onInstance={(inst) => {
              mountedRef.current = inst;
            }}
            onViewportChange={(vp) => {
              lastVp = vp;
            }}
            viewport={{
              dayWidth: 30,
              rowHeight: 40,
              rowHeightMode: "custom",
              attributeFilter: null,
              exclusions: { categories: ["ops"] }
            }}
          />
        )
      );
      expect(getReactRowIds()).toEqual(["t1", "t3", "t4"]);
      expect(mountedRef.current?.getExclusions().categories).toEqual(["ops"]);

      act(() => {
        mountedRef.current?.setExclusions({ categories: ["core"] });
      });
      expect(getReactRowIds()).toEqual(["t2", "t4"]);
      expect(lastVp.exclusions?.categories).toEqual(["core"]);

      // Omitting stateful filter keys in next React viewport prop clears them on the engine
      act(() =>
        root.render(
          <Jantt
            data={plan}
            showToolbar={false}
            viewport={{
              dayWidth: 30,
              rowHeight: 40,
              rowHeightMode: "custom"
            }}
          />
        )
      );
      expect(getReactRowIds()).toEqual(["t1", "t2", "t3", "t4"]);
      expect(mountedRef.current?.getExclusions().categories).toEqual([]);
      expect(mountedRef.current?.getAttributeFilter().statuses).toEqual([]);
    } finally {
      act(() => root.unmount());
      reactHost.remove();
    }

    // Standalone Auto-Color Category Legend reflects exclusions & conflicts and Show all clears both
    const legendHost = document.createElement("div");
    legendHost.style.width = "960px";
    legendHost.style.height = "420px";
    document.body.appendChild(legendHost);
    const legendInstance = renderJantt(legendHost, plan, {
      showToolbar: false,
      showAutoColorLegend: true,
      viewport: {
        dayWidth: 30,
        rowHeight: 40,
        rowHeightMode: "custom",
        autoColor: { strategy: "category", muteCompleted: true },
        selectedCategories: ["ops"],
        exclusions: { categories: ["ops"] }
      }
    });
    try {
      const opsLegendItem = legendHost.querySelector<HTMLButtonElement>('.jantt-autocolor-legend-item[data-legend-cat="ops"]');
      expect(opsLegendItem?.classList.contains("is-excluded")).toBe(true);
      expect(opsLegendItem?.classList.contains("has-conflict")).toBe(true);
      const showAll = legendHost.querySelector<HTMLButtonElement>(".jantt-autocolor-legend-clear");
      expect(showAll).toBeTruthy();
      showAll!.click();
      expect(legendInstance.getSelectedCategories()).toEqual([]);
      expect(legendInstance.getExclusions().categories).toEqual([]);
    } finally {
      legendInstance.destroy();
      legendHost.remove();
    }
  });
});
