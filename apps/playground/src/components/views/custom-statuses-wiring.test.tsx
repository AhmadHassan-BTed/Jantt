// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { JanttData, StatusRegistry, Task } from "@jantt/core";

/**
 * The board's statuses reach every engine the app calls: EVM and schedule health (summary view),
 * Monte Carlo (worker input), resource leveling (main thread and worker message) and the app's
 * task sidebar. The engines are spied on; their own behaviour with a registry is tested in core.
 */
const spies = vi.hoisted(() => ({
  runMonteCarlo: vi.fn(() => new Promise(() => {})),
  createTaskSidebar: vi.fn()
}));

vi.mock("@jantt/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@jantt/core")>();
  return {
    ...actual,
    calculateEVM: vi.fn(actual.calculateEVM),
    auditScheduleIntegrity: vi.fn(actual.auditScheduleIntegrity),
    detectOverAllocations: vi.fn(actual.detectOverAllocations),
    levelResources: vi.fn(actual.levelResources),
    createScheduleWorkerClient: vi.fn(() => ({ runMonteCarlo: spies.runMonteCarlo, terminate: vi.fn() })),
    createTaskSidebar: spies.createTaskSidebar.mockImplementation(() => ({ close: vi.fn(), requestDismiss: vi.fn() }))
  };
});

import * as core from "@jantt/core";
import { BudgetKpiView } from "./BudgetKpiView";
import { ResourceLevelingPanel } from "./ResourceLevelingPanel";
import { MonteCarloModal } from "../modals/MonteCarloModal";
import { useTaskDetailSidebar } from "../../hooks/useTaskDetailSidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  vi.mocked(core.calculateEVM).mockClear();
  vi.mocked(core.auditScheduleIntegrity).mockClear();
  vi.mocked(core.detectOverAllocations).mockClear();
  vi.mocked(core.levelResources).mockClear();
  spies.runMonteCarlo.mockClear();
  spies.createTaskSidebar.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const STATUSES = [
  { id: "apply-now", label: "Apply now", color: "#16A34A", category: "active" },
  { id: "sent", label: "Sent", color: "#0EA5E9", category: "done" }
];

const plan = (): JanttData =>
  ({
    meta: { title: "Uni", statuses: STATUSES },
    tasks: [
      { id: "t1", label: "Apply", assignee: "ann", start: "2026-12-07", end: "2026-12-11", status: "apply-now", progress: 0 },
      { id: "t2", label: "Letter", assignee: "ann", start: "2026-12-07", end: "2026-12-11", status: "sent", progress: 1 }
    ]
  }) as unknown as JanttData;

const registryOf = (options: unknown): StatusRegistry | undefined => (options as { statusRegistry?: StatusRegistry } | undefined)?.statusRegistry;

describe("engines get the board's statuses", () => {
  it("summary view: EVM and schedule health", () => {
    const p = plan();
    act(() =>
      root.render(
        <BudgetKpiView
          parsedData={p}
          summaryKpiTasks={p.tasks}
          sortedSummaryTasks={p.tasks}
          summarySortConfig={{ column: null, direction: null } as never}
          setSummarySortConfig={vi.fn()}
          handleSummarySort={vi.fn()}
          isTaskMatchingDateFilter={() => true}
          effectivePeople={[]}
          teams={[]}
        />
      )
    );
    const evmOptions = vi.mocked(core.calculateEVM).mock.calls.slice(-1)[0]?.[1];
    expect(registryOf(evmOptions)?.get("apply-now")?.base).toBe("in-progress");
    const healthOptions = vi.mocked(core.auditScheduleIntegrity).mock.calls.slice(-1)[0]?.[2];
    expect(registryOf(healthOptions)?.get("sent")?.category).toBe("done");
  });

  it("Monte Carlo: the worker input carries meta.statuses", () => {
    const p = plan();
    act(() => root.render(<MonteCarloModal show onClose={vi.fn()} parsedData={p} />));
    expect(spies.runMonteCarlo).toHaveBeenCalled();
    const input = (spies.runMonteCarlo.mock.calls[0] as unknown[])[0] as JanttData;
    expect(input.meta?.statuses).toEqual(STATUSES);
    expect(input.tasks.map((t: Task) => t.id)).toEqual(["t1", "t2"]);
  });

  it("resource leveling: detection and the main-thread run get the registry, the worker message gets the statuses", () => {
    const p = plan();
    act(() => root.render(<ResourceLevelingPanel data={p} onCommit={vi.fn()} readOnly={false} />));
    expect(registryOf(vi.mocked(core.detectOverAllocations).mock.calls.slice(-1)[0]?.[1])?.get("apply-now")?.base).toBe("in-progress");

    const preview = () => Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Preview leveling")!;
    // No Worker (jsdom): the same run on the main thread.
    act(() => preview().click());
    expect(registryOf(vi.mocked(core.levelResources).mock.calls.slice(-1)[0]?.[1])?.get("sent")?.custom).toBe(true);

    const posted: unknown[] = [];
    class FakeWorker {
      onmessage: unknown = null;
      onerror: unknown = null;
      postMessage(message: unknown) {
        posted.push(message);
      }
      terminate() {}
    }
    vi.stubGlobal("Worker", FakeWorker);
    act(() => preview().click());
    const message = posted[0] as { statuses?: unknown; options: Record<string, unknown> };
    expect(message.statuses).toEqual(STATUSES);
    // The registry carries functions, so it is never posted.
    expect("statusRegistry" in message.options).toBe(false);
  });

  it("the app's task sidebar gets the registry", () => {
    const p = plan();
    let open: ((task: Task) => void) | null = null;
    function Harness() {
      open = useTaskDetailSidebar({
        parsedData: p,
        activeTheme: { vars: {}, className: "" } as never,
        activeView: "kanban",
        handleChartCommit: vi.fn()
      }).openTaskDetailSidebar as (task: Task) => void;
      return null;
    }
    act(() => root.render(<Harness />));
    act(() => open!(p.tasks[0]));
    const options = spies.createTaskSidebar.mock.calls.slice(-1)[0]?.[0];
    expect(registryOf(options)?.get("apply-now")?.label).toBe("Apply now");
  });
});
