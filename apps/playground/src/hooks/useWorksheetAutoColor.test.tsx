// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { JanttData } from "@jantt/core";
import { PROJECT_SCOPED_KEY_PREFIXES } from "../constants";
import { purgeProjectStorage } from "../utils";
import { storageService } from "../services/storage";
import {
  autoColorStorageKey,
  useWorksheetAutoColor
} from "./useWorksheetAutoColor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useWorksheetAutoColor (per-worksheet & sheet-property scoped)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("persists Auto-Color onto each writable sheet meta.autoColor without cross-worksheet leakage", () => {
    const planA: JanttData = {
      meta: { title: "Worksheet A" },
      tasks: [{ id: "a1", category: "dev", start: "2026-09-01", end: "2026-09-03", color: "#FF5733" }]
    };
    const planB: JanttData = {
      meta: { title: "Worksheet B" },
      tasks: [{ id: "b1", category: "dev", start: "2026-09-01", end: "2026-09-03" }]
    };

    const sheets: Record<string, JanttData> = { "proj-a": planA, "proj-b": planB };
    const commits: JanttData[] = [];
    let currentHook!: ReturnType<typeof useWorksheetAutoColor>;

    function Harness({ projectId }: { projectId: string }) {
      const [data, setData] = React.useState(() => sheets[projectId]);
      React.useEffect(() => {
        setData(sheets[projectId]);
      }, [projectId]);
      currentHook = useWorksheetAutoColor(
        projectId,
        data,
        (next) => {
          sheets[projectId] = next;
          commits.push(next);
          setData(next);
        },
        false
      );
      return null;
    }

    const root = createRoot(document.createElement("div"));
    act(() => root.render(<Harness projectId="proj-a" />));
    expect(currentHook.autoColor.strategy).toBe("off");

    // Enable Auto-Color on Worksheet A -> saved directly to Worksheet A's meta.autoColor
    act(() => currentHook.setAutoColorStrategy("time"));
    expect(sheets["proj-a"].meta?.autoColor).toEqual({
      strategy: "time",
      muteCompleted: true,
      soonDays: 7
    });
    expect(sheets["proj-a"].tasks[0].color).toBe("#FF5733");
    expect(currentHook.autoColor.strategy).toBe("time");

    // Switch to Worksheet B -> unaffected ("off")
    act(() => root.render(<Harness projectId="proj-b" />));
    expect(currentHook.autoColor.strategy).toBe("off");
    expect(sheets["proj-b"].meta?.autoColor).toBeUndefined();

    // Switch back to Worksheet A -> restores "time" from sheet A
    act(() => root.render(<Harness projectId="proj-a" />));
    expect(currentHook.autoColor.strategy).toBe("time");

    // Turn off on Worksheet A -> removes meta.autoColor cleanly and leaves task.color intact
    act(() => currentHook.setAutoColorStrategy("off"));
    expect(sheets["proj-a"].meta?.autoColor).toBeUndefined();
    expect(sheets["proj-a"].tasks[0].color).toBe("#FF5733");

    act(() => root.unmount());
  });

  it("scopes read-only room viewer overrides per projectId and cleans them up with purgeProjectStorage", () => {
    const readOnlyPlan: JanttData = {
      meta: { title: "Shared Room" },
      tasks: [{ id: "r1", category: "dev", start: "2026-09-01", end: "2026-09-02" }]
    };
    const commitSpy = vi.fn();
    let hook!: ReturnType<typeof useWorksheetAutoColor>;

    function ViewerHarness({ projectId }: { projectId: string }) {
      hook = useWorksheetAutoColor(projectId, readOnlyPlan, commitSpy, true);
      return null;
    }

    const root = createRoot(document.createElement("div"));
    act(() => root.render(<ViewerHarness projectId="room-alpha" />));

    act(() => hook.setAutoColorStrategy("dependency"));
    expect(commitSpy).not.toHaveBeenCalled();
    expect(hook.autoColor.strategy).toBe("dependency");
    expect(storageService.getItem(autoColorStorageKey("room-alpha"))).toEqual({
      strategy: "dependency",
      muteCompleted: true,
      soonDays: 7
    });
    expect(autoColorStorageKey("room-alpha")).toBe(`${PROJECT_SCOPED_KEY_PREFIXES.AUTO_COLOR}room-alpha`);

    // Switching to another room stays at "off"
    act(() => root.render(<ViewerHarness projectId="room-beta" />));
    expect(hook.autoColor.strategy).toBe("off");

    // Deleting room-alpha purges its scoped key cleanly
    purgeProjectStorage("room-alpha");
    expect(storageService.getItem(autoColorStorageKey("room-alpha"))).toBeNull();

    act(() => root.unmount());
  });
});

