// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { JanttData } from "@jantt/core";
import { CopilotDiffPreview } from "../copilot/CopilotDiffPreview";
import { StaleCopyDialog } from "../cloud/StaleCopyDialog";
import { SyncNowButton } from "../cloud/SyncNowButton";
import { CloudBar } from "../layout/CloudBar";
import { computePlanDiff, onlyTaskChanges } from "../../services/ai/plan-differ";
import type { StaleCopyPrompt } from "../../hooks/useRoomSync";
import { translateEnglish } from "../../i18n";
import { translateNotice } from "../../i18n/notices";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // jsdom has no layout: report every element as rendered so focus management sees it.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  document.body.style.overflow = "";
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const render = (ui: React.ReactElement) => act(() => root.render(ui));
const click = (el: Element) => act(() => (el as HTMLElement).click());
const byText = (text: string, selector = "button") =>
  Array.from(document.querySelectorAll<HTMLElement>(selector)).find((el) => el.textContent?.includes(text));

const task = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  label: `Task ${id}`,
  start: "2026-12-01",
  end: "2026-12-05",
  ...extra
});
const planOf = (tasks: Array<Record<string, unknown>>, extra: Partial<JanttData> = {}): JanttData =>
  ({ meta: { title: "Board" }, tasks, ...extra }) as unknown as JanttData;

/* ------------------------------------------------------------------ */
describe("CopilotDiffPreview (shared task list)", () => {
  it("still shows the Plan Changes Summary with added, modified (fields and dates) and removed tasks", () => {
    const before = planOf([task("a"), task("b"), task("c")]);
    const after = planOf([task("a", { end: "2026-12-08", label: "Task a v2" }), task("b"), task("d")], {
      categories: { x: { label: "X", color: "#fff" } }
    } as Partial<JanttData>);
    const diff = computePlanDiff(before, after);
    const onAccept = vi.fn();
    const onReject = vi.fn();
    render(<CopilotDiffPreview diff={diff} onAccept={onAccept} onReject={onReject} />);

    expect(container.querySelector(".copilot-diff-title")?.textContent).toBe("Plan Changes Summary");
    const summaryText = diff.summary.map((item) => translateNotice(item, translateEnglish)).join(" • ");
    expect(container.querySelector(".copilot-diff-summary-text")?.textContent).toBe(summaryText);
    expect(summaryText).toContain("Updated categories");
    const groups = Array.from(container.querySelectorAll(".copilot-diff-group-label")).map((g) => g.textContent);
    expect(groups).toEqual(["Added (1)", "Modified (1)", "Removed (1)"]);
    const items = Array.from(container.querySelectorAll(".copilot-diff-item")).map((li) => li.textContent);
    expect(items[0]).toBe("+ Task d");
    expect(items[1]).toContain("~ Task a v2 (label, end)");
    expect(items[1]).toContain("Finish 2026-12-05 → 2026-12-08 (+3d)");
    expect(items[2]).toBe("- Task c");

    click(byText("Apply Changes")!);
    click(byText("Discard")!);
    expect(onAccept).toHaveBeenCalledTimes(1);
    expect(onReject).toHaveBeenCalledTimes(1);
  });

  it("shows the applied badge and Revert after applying", () => {
    const onRevert = vi.fn();
    render(<CopilotDiffPreview diff={computePlanDiff(planOf([]), planOf([task("a")]))} applied onRevert={onRevert} />);
    expect(byText("Applied to Plan", "span")).toBeTruthy();
    expect(byText("Apply Changes")).toBeUndefined();
    click(byText("Revert")!);
    expect(onRevert).toHaveBeenCalledTimes(1);
  });
});

/* ------------------------------------------------------------------ */
describe("StaleCopyDialog", () => {
  const cloud = planOf([task("t1", { label: "Current" }), task("t2"), task("t3")], {
    categories: { a: { label: "A", color: "#000" } }
  } as Partial<JanttData>);
  const mine = planOf([task("t1", { label: "Old", start: "2026-11-28" }), task("t2"), task("t9")]);
  const prompt: StaleCopyPrompt = {
    roomId: "room_abc123def0",
    reason: "older-copy",
    diff: onlyTaskChanges(computePlanDiff(cloud, mine)),
    listedFrom: "start"
  };

  it("lists only the tasks that differ, in plain words", () => {
    render(<StaleCopyDialog prompt={prompt} onChoose={() => {}} />);
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain("Your copy is older than the cloud copy");
    expect(dialog.textContent).toContain("so it was not saved");
    // The list is measured from the last cloud copy this device synced (its merge base): say so.
    expect(dialog.textContent).toContain("Tasks that differ from the last cloud copy this device synced");
    expect(dialog.textContent).toContain("different from the last cloud copy this device synced");
    const groups = Array.from(dialog.querySelectorAll(".copilot-diff-group-label")).map((g) => g.textContent);
    expect(groups).toEqual(["Missing from your copy (1)", "Different in your copy (1)", "Only in your copy (1)"]);
    const items = Array.from(dialog.querySelectorAll(".copilot-diff-item")).map((li) => li.textContent);
    expect(items[0]).toBe("- Task t3");
    expect(items[1]).toContain("~ Old (label, start)");
    expect(items[1]).toContain("Start 2026-12-01 → 2026-11-28 (-3d)");
    expect(items[2]).toBe("+ Task t9");
    // Nothing but tasks: categories differ too, but are not listed or summarized.
    expect(dialog.textContent).not.toMatch(/categor/i);
    expect(dialog.querySelector(".copilot-diff-summary-text")?.textContent).toBe(
      "Added 1 task • Modified 1 task • Removed 1 task"
    );
    expect(dialog.textContent).toContain("for everyone, including removing tasks");
    expect(dialog.textContent).not.toContain("—");
  });

  it.each([
    ["Use the cloud copy", "cloud"],
    ["Keep my changes", "mine"],
    ["Cancel", "cancel"]
  ] as const)("'%s' chooses %s", (label, choice) => {
    const onChoose = vi.fn();
    render(<StaleCopyDialog prompt={prompt} onChoose={onChoose} />);
    click(document.querySelector(`[data-action="${choice}"]`)!);
    expect(byText(label)).toBeTruthy();
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith(choice);
  });

  it("says the list is measured from the cloud copy when the copy's start is unknown", () => {
    render(<StaleCopyDialog prompt={{ ...prompt, listedFrom: "cloud" }} onChoose={() => {}} />);
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain("Your copy is older than the cloud copy");
    expect(dialog.textContent).toContain("Tasks that differ from the cloud");
    expect(dialog.textContent).not.toContain("this device synced");
    expect(dialog.textContent).not.toContain("—");
  });

  it("says what 'Keep my changes' applies for each reason", () => {
    render(<StaleCopyDialog prompt={prompt} onChoose={() => {}} />);
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain("Everything else in the cloud stays as it is.");
    render(<StaleCopyDialog prompt={{ ...prompt, reason: "both-changed" }} onChoose={() => {}} />);
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain("Apply your changes to the latest cloud copy, for everyone, including removing tasks.");
    expect(dialog.textContent).not.toContain("Everything else in the cloud stays as it is.");
  });

  it("focuses the safe choice and treats Escape as Cancel", () => {
    const onChoose = vi.fn();
    render(<StaleCopyDialog prompt={prompt} onChoose={onChoose} />);
    expect(document.activeElement?.textContent).toBe("Use the cloud copy");
    act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onChoose).toHaveBeenCalledWith("cancel");
  });
});

/* ------------------------------------------------------------------ */
describe("Sync button", () => {
  it("shows Sync, a spinner while checking, then the result for a while", () => {
    vi.useFakeTimers();
    const onSync = vi.fn();
    render(<SyncNowButton check={{ result: null, message: "", at: 0 }} onSync={onSync} />);
    const button = () => container.querySelector("button")!;
    expect(button().textContent).toBe("Sync");
    click(button());
    expect(onSync).toHaveBeenCalledTimes(1);

    render(<SyncNowButton check={{ result: "checking", message: "Checking the cloud…", at: Date.now() }} onSync={onSync} />);
    expect(button().disabled).toBe(true);
    expect(button().textContent).toBe("Checking…");

    for (const [result, message] of [
      ["up-to-date", "Up to date"],
      ["cloud-newer", "Cloud is newer (updated)"],
      ["local-changes", "You have changes not in the cloud"]
    ] as const) {
      render(<SyncNowButton check={{ result, message, at: Date.now() }} onSync={onSync} />);
      expect(button().textContent).toBe(message);
      expect(button().dataset.syncResult).toBe(result);
    }
    act(() => {
      vi.advanceTimersByTime(6500);
    });
    expect(button().textContent).toBe("Sync");
    expect(button().title).toContain("You have changes not in the cloud");
  });

  it("sits in the cloud room panel next to the status", () => {
    const onSyncNow = vi.fn();
    render(
      <CloudBar
        activeRoomId="room_abc123def0"
        activeRoomRole="collaborator"
        syncStatus="in-sync"
        syncMessage="All changes saved"
        onSyncNow={onSyncNow}
        cloudCheck={{ result: null, message: "", at: 0 }}
      />
    );
    click(byText("Sync")!);
    expect(onSyncNow).toHaveBeenCalledTimes(1);
  });
});
