// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { createTaskSidebar } from "../src/sidebar";
import { getStatusRegistry } from "../src/custom-status";
import type { Task } from "../src/types";

const BOARD_STATUSES = [
  { id: "apply-now", label: "Apply now", color: "#16A34A", category: "active" },
  { id: "waiting-ielts", label: "Waiting on IELTS", color: "#F59E0B", category: "waiting", auto: { readyStatus: "apply-now" } },
  { id: "got-it", label: "Got it", color: "#10B981", category: "done" }
];
const registry = getStatusRegistry({ meta: { statuses: BOARD_STATUSES } });
const categories = { dev: { label: "Dev", color: "#3B82F6" } };

describe("sidebar status menu with custom statuses", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("offers the board's statuses after the built-ins with their labels and colors", () => {
    const task: Task = { id: "t1", label: "Build", category: "dev", start: "2026-09-01", end: "2026-09-05", status: "apply-now", progress: 0.4 };
    const onSave = vi.fn();
    const sidebar = createTaskSidebar({ task, allTasks: [task], categories, onSave, onClose: vi.fn(), statusRegistry: registry });
    const trigger = sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-status")!;
    expect(trigger.textContent?.trim()).toBe("Apply now");
    expect(trigger.style.getPropertyValue("--status-accent")).toBe("#16A34A");
    trigger.click();
    const menu = sidebar.element.querySelector<HTMLElement>("#jantt-sidebar-status-picker .jantt-status-menu")!;
    const ids = Array.from(menu.querySelectorAll<HTMLButtonElement>(".jantt-status-option")).map((o) => o.dataset.statusOpt);
    expect(ids.length).toBe(14);
    expect(ids.slice(11)).toEqual(["apply-now", "waiting-ielts", "got-it"]);

    // Moving progress to 100% keeps the custom status (its base caps progress at 99%)
    const progInput = sidebar.element.querySelector<HTMLInputElement>("#jantt-sidebar-prog-input")!;
    progInput.value = "100";
    progInput.dispatchEvent(new Event("input", { bubbles: true }));
    expect(trigger.dataset.status).toBe("apply-now");
    sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-save")!.click();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ status: "apply-now", progress: 0.99 }));
  });

  it("choosing a custom done status sets progress to 100%", () => {
    const task: Task = { id: "t1", label: "Build", category: "dev", start: "2026-09-01", end: "2026-09-05", status: "in-progress", progress: 0.4 };
    const onSave = vi.fn();
    const sidebar = createTaskSidebar({ task, allTasks: [task], categories, onSave, onClose: vi.fn(), statusRegistry: registry });
    sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-status")!.click();
    sidebar.element.querySelector<HTMLButtonElement>('[data-status-opt="got-it"]')!.click();
    expect(sidebar.element.querySelector<HTMLInputElement>("#jantt-sidebar-prog-input")!.value).toBe("100");
    sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-save")!.click();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ status: "got-it", progress: 1 }));
  });

  it("shows what an automatic status resolves to, naming the blocking rows", () => {
    const gate: Task = { id: "g", label: "IELTS result", category: "dev", start: "2026-09-01", end: "2026-09-02", status: "in-progress" };
    const task: Task = { id: "t1", label: "Apply", category: "dev", start: "2026-09-03", end: "2026-09-05", status: "waiting-ielts", dependsOn: "g" };
    const sidebar = createTaskSidebar({ task, allTasks: [gate, task], categories, onSave: vi.fn(), onClose: vi.fn(), statusRegistry: registry });
    const hint = sidebar.element.querySelector<HTMLElement>("#jantt-sidebar-status-resolved")!;
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toContain("Waiting on IELTS (IELTS result)");

    // Picking a plain status hides the hint
    sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-status")!.click();
    sidebar.element.querySelector<HTMLButtonElement>('[data-status-opt="in-progress"]')!.click();
    expect(hint.hidden).toBe(true);
  });

  it("an automatic status whose rows are done shows the ready status", () => {
    const gate: Task = { id: "g", label: "IELTS result", category: "dev", start: "2026-09-01", end: "2026-09-02", status: "completed" };
    const task: Task = { id: "t1", label: "Apply", category: "dev", start: "2026-09-03", end: "2026-09-05", status: "waiting-ielts", dependsOn: "g" };
    const sidebar = createTaskSidebar({ task, allTasks: [gate, task], categories, onSave: vi.fn(), onClose: vi.fn(), statusRegistry: registry });
    expect(sidebar.element.querySelector<HTMLElement>("#jantt-sidebar-status-resolved")!.textContent).toContain("Apply now");
  });

  it("without a registry, a custom status is shown as raw text and never rewritten on save", () => {
    const task: Task = { id: "t1", label: "Build", category: "dev", start: "2026-09-01", end: "2026-09-05", status: "apply-now", progress: 0.4 };
    const onSave = vi.fn();
    const sidebar = createTaskSidebar({ task, allTasks: [task], categories, onSave, onClose: vi.fn() });
    const trigger = sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-status")!;
    expect(trigger.textContent?.trim()).toBe("apply-now");
    expect(sidebar.element.querySelector<HTMLElement>("#jantt-sidebar-status-resolved")!.hidden).toBe(true);
    const progInput = sidebar.element.querySelector<HTMLInputElement>("#jantt-sidebar-prog-input")!;
    progInput.value = "100";
    progInput.dispatchEvent(new Event("input", { bubbles: true }));
    sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-save")!.click();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ status: "apply-now", progress: 1 }));
  });
});
