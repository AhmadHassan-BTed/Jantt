// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createTaskSidebar } from "../src/sidebar";
import { validate } from "../src/validator";
import { cleanPlanForSharing } from "../src/share-coder";
import {
  collectPlanTags,
  commitPendingTagInput,
  filterTagSuggestions,
  normalizeTagsList
} from "../src/tags";
import { WORKFLOW_STATUS_OPTIONS, getTaskStatusMeta } from "../src/status";
import {
  collectPlanCustomAttributes,
  filterCustomAttributeKeySuggestions,
  filterCustomAttributeValueSuggestions,
  getCustomAttributeValues
} from "../src/custom-fields";
import {
  collectPlanAssignees,
  collectPlanCategories,
  ensureCategoryInMap,
  filterAssigneeSuggestions,
  filterCategorySuggestions,
  getTaskPriorityMeta,
  resolveCategoryChoice
} from "../src/field-options";
import type { JanttData, Task } from "../src/types";

describe("Tags & Status Helpers", () => {
  it("normalizes, deduplicates, collects, and filters plan tags across live tasks and notes", () => {
    expect(normalizeTagsList(["  Core ", "core", "", "  Dev   Ops "])).toEqual(["Core", "Dev Ops"]);

    const data: JanttData = {
      tasks: [
        { id: "t1", category: "dev", start: "2026-09-01", end: "2026-09-02", tags: ["Backend", "API"] },
        { id: "t2", category: "dev", start: "2026-09-01", end: "2026-09-02", tags: ["DeletedOnly"], _deleted: true }
      ],
      notes: [
        { id: "n1", title: "RFC", content: "Body", tags: ["Architecture", "api"] },
        { id: "n2", title: "Old", content: "Body", tags: ["Gone"], _deleted: true }
      ]
    };

    const collected = collectPlanTags(data, ["Frontend"]);
    expect(collected).toEqual(["API", "Architecture", "Backend", "Frontend"]);

    const emptyQuery = filterTagSuggestions(collected, ["API"], "");
    expect(emptyQuery.matches).toEqual(["Architecture", "Backend", "Frontend"]);
    expect(emptyQuery.canCreate).toBe(false);

    const partialQuery = filterTagSuggestions(collected, ["API"], "ar");
    expect(partialQuery.matches).toEqual(["Architecture"]);
    expect(partialQuery.canCreate).toBe(true);
    expect(partialQuery.draftTag).toBe("ar");

    const exactCaseInsensitive = filterTagSuggestions(collected, [], "backend");
    expect(exactCaseInsensitive.matches).toEqual(["Backend"]);
    expect(exactCaseInsensitive.canCreate).toBe(false);

    expect(commitPendingTagInput(["API"], "backend, Security", collected)).toEqual(["API", "Backend", "Security"]);
  });

  it("provides distinct semantic colors for every workflow status", () => {
    const colors = new Set(WORKFLOW_STATUS_OPTIONS.map((o) => o.color));
    expect(colors.size).toBe(WORKFLOW_STATUS_OPTIONS.length);
    expect(getTaskStatusMeta("not-started").color).toBe("#64748B");
    expect(getTaskStatusMeta("in-progress").color).toBe("#0EA5E9");
    expect(getTaskStatusMeta("waiting").color).toBe("#6366F1");
    expect(getTaskStatusMeta("on-hold").color).toBe("#8B5CF6");
    expect(getTaskStatusMeta("attention-needed").color).toBe("#F97316");
    expect(getTaskStatusMeta("blocked").color).toBe("#F43F5E");
    expect(getTaskStatusMeta("submitted").color).toBe("#F59E0B");
    expect(getTaskStatusMeta("completed").color).toBe("#10B981");
    expect(getTaskStatusMeta("done").id).toBe("completed");
    expect(getTaskStatusMeta("skipped").color).toBe("#0891B2");
    expect(getTaskStatusMeta("canceled").color).toBe("#78716C");
    expect(getTaskStatusMeta("cancelled").id).toBe("canceled");
    expect(getTaskStatusMeta("aborted").color).toBe("#DC2626");
  });

  it("validates task tags and prunes empty tags arrays during sharing cleanup", () => {
    const res = validate({
      categories: { dev: { label: "Dev", color: "#3B82F6" } },
      tasks: [{ id: "t1", category: "dev", start: "2026-09-01", end: "2026-09-03", tags: ["OK", 123 as any] }]
    });
    expect(res.valid).toBe(true);
    expect(res.warnings?.some((w) => w.path === "tasks[0].tags")).toBe(true);

    const cleaned = cleanPlanForSharing({
      tasks: [{ id: "t1", category: "dev", start: "2026-09-01", end: "2026-09-03", tags: [] }],
      notes: [{ id: "n1", title: "Note", content: "Body", tags: [] }]
    });
    expect(cleaned.tasks[0].tags).toBeUndefined();
    expect(cleaned.notes?.[0].tags).toBeUndefined();
  });
});

describe("Task Sidebar Tags Combobox & Colored Status Picker", () => {
  const categories = { dev: { label: "Development", color: "#3B82F6" } };

  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.querySelectorAll(".jantt-sidebar-backdrop").forEach((el) => el.remove());
  });

  it("shows existing tags on click, filters while typing, and commits leftover text as a new tag", () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const t1: Task = { id: "t1", label: "API", category: "dev", start: "2026-09-01", end: "2026-09-05", tags: ["Backend"] };
    const t2: Task = { id: "t2", label: "UI", category: "dev", start: "2026-09-01", end: "2026-09-05", tags: ["Frontend", "Design"] };

    const sidebar = createTaskSidebar({
      task: t1,
      allTasks: [t1, t2],
      allTags: ["Architecture", "Backend", "Design", "Frontend"],
      categories,
      onSave,
      onClose
    });

    const input = sidebar.element.querySelector<HTMLInputElement>("#jantt-sidebar-tags-input")!;
    const listbox = sidebar.element.querySelector<HTMLElement>(".jantt-tag-dropdown")!;
    expect(listbox.hidden).toBe(true);

    // Click/focus opens dropdown with all available existing tags (excluding already selected "Backend")
    input.dispatchEvent(new FocusEvent("focus"));
    expect(listbox.hidden).toBe(false);
    const initialOptions = Array.from(listbox.querySelectorAll<HTMLButtonElement>("[data-tag-pick]")).map(
      (b) => b.dataset.tagPick
    );
    expect(initialOptions).toEqual(["Architecture", "Design", "Frontend"]);

    // Typing filters matching existing options and offers "+ New tag" when partial
    input.value = "fr";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const filteredOptions = Array.from(listbox.querySelectorAll<HTMLButtonElement>("[data-tag-pick]")).map(
      (b) => b.dataset.tagPick
    );
    expect(filteredOptions).toEqual(["Frontend", "fr"]);

    // Click existing option "Frontend"
    listbox.querySelector<HTMLButtonElement>('[data-tag-pick="Frontend"]')!.click();
    expect(input.value).toBe("");
    const chipsAfterPick = Array.from(sidebar.element.querySelectorAll(".jantt-tag-chip-label")).map((el) => el.textContent);
    expect(chipsAfterPick).toEqual(["#Backend", "#Frontend"]);

    // Type a brand new tag that matches nothing and leave it in the field without pressing Enter
    input.value = "Security";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(listbox.querySelector('[data-tag-pick="Security"]')).not.toBeNull();

    // Escape closes only the dropdown, keeping the sidebar open
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(listbox.hidden).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    // Blur (leaving the text there) commits "Security" as a new tag
    const wrap = sidebar.element.querySelector<HTMLElement>("#jantt-sidebar-tags-wrap")!;
    wrap.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
    expect(input.value).toBe("");
    const chipsAfterBlur = Array.from(sidebar.element.querySelectorAll(".jantt-tag-chip-label")).map((el) => el.textContent);
    expect(chipsAfterBlur).toEqual(["#Backend", "#Frontend", "#Security"]);

    sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-save")!.click();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ tags: ["Backend", "Frontend", "Security"] }));
  });

  it("renders colored status trigger and options and syncs bidirectionally with progress", () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const task: Task = {
      id: "t1",
      label: "Build",
      category: "dev",
      start: "2026-09-01",
      end: "2026-09-05",
      status: "in-progress",
      progress: 0.4
    };

    const sidebar = createTaskSidebar({ task, allTasks: [task], categories, onSave, onClose });
    const trigger = sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-status")!;
    const menu = sidebar.element.querySelector<HTMLElement>("#jantt-sidebar-status-picker .jantt-status-menu")!;
    const progInput = sidebar.element.querySelector<HTMLInputElement>("#jantt-sidebar-prog-input")!;

    expect(trigger.dataset.status).toBe("in-progress");
    expect(trigger.style.getPropertyValue("--status-accent")).toBe("#0EA5E9");
    expect(trigger.textContent?.trim()).toBe("In Progress");

    trigger.click();
    expect(menu.hidden).toBe(false);
    const options = Array.from(menu.querySelectorAll<HTMLButtonElement>(".jantt-status-option"));
    expect(options.length).toBe(11);
    for (const opt of options) {
      expect(opt.style.getPropertyValue("--status-accent")).toMatch(/^#/);
    }

    // Select Completed -> trigger color turns emerald and progress becomes 100%
    menu.querySelector<HTMLButtonElement>('[data-status-opt="completed"]')!.click();
    expect(menu.hidden).toBe(true);
    expect(trigger.dataset.status).toBe("completed");
    expect(trigger.style.getPropertyValue("--status-accent")).toBe("#10B981");
    expect(trigger.textContent?.trim()).toBe("Completed");
    expect(progInput.value).toBe("100");

    // Moving progress slider back to 25% syncs trigger back to In Progress blue
    progInput.value = "25";
    progInput.dispatchEvent(new Event("input", { bubbles: true }));
    expect(trigger.dataset.status).toBe("in-progress");
    expect(trigger.style.getPropertyValue("--status-accent")).toBe("#0EA5E9");

    sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-save")!.click();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ status: "in-progress", progress: 0.25 }));
  });

  it("collects and filters plan custom attribute names and values safely", () => {
    const t1: Task = {
      id: "t1",
      category: "dev",
      start: "2026-09-01",
      end: "2026-09-05",
      fields: { environment: "production", priorityTier: "P1" }
    };
    const t2: Task = {
      id: "t2",
      category: "dev",
      start: "2026-09-01",
      end: "2026-09-05",
      fields: { environment: "staging", owner: "Alice" }
    };
    const deleted: Task = {
      id: "t3",
      category: "dev",
      start: "2026-09-01",
      end: "2026-09-05",
      _deleted: true,
      fields: { obsoleteKey: "ignored" }
    };

    const catalog = collectPlanCustomAttributes([t1, t2, deleted], { jira: ["JANTT-101"] });
    expect(catalog.keys).toEqual(["environment", "jira", "owner", "priorityTier"]);
    expect(getCustomAttributeValues(catalog, "ENVIRONMENT")).toEqual(["production", "staging"]);
    expect(getCustomAttributeValues(catalog, "jira")).toEqual(["JANTT-101"]);

    const keySuggestions = filterCustomAttributeKeySuggestions(catalog.keys, ["environment"], "pr");
    expect(keySuggestions.matches).toEqual(["priorityTier"]);
    expect(keySuggestions.canCreate).toBe(true);
    expect(keySuggestions.draft).toBe("pr");

    // Existing row value focus (filterActive = false) keeps all options visible despite current text
    const rowInitial = filterCustomAttributeValueSuggestions(["production", "staging"], "production", false);
    expect(rowInitial.matches).toEqual(["production", "staging"]);
    expect(rowInitial.canCreate).toBe(false);

    // Active typing filters existing values and allows keeping/creating a custom value
    const rowTyped = filterCustomAttributeValueSuggestions(["production", "staging"], "canary", true);
    expect(rowTyped.matches).toEqual([]);
    expect(rowTyped.canCreate).toBe(true);
    expect(rowTyped.draft).toBe("canary");
  });

  it("provides searchable dropdowns for custom attribute names and values and commits leftover inputs on save", () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const t1: Task = {
      id: "t1",
      label: "API",
      category: "dev",
      start: "2026-09-01",
      end: "2026-09-05",
      fields: { tier: "gold" }
    };
    const t2: Task = {
      id: "t2",
      label: "UI",
      category: "dev",
      start: "2026-09-01",
      end: "2026-09-05",
      fields: { tier: "silver", environment: "production", owner: "Alice" }
    };
    const t3: Task = {
      id: "t3",
      label: "QA",
      category: "dev",
      start: "2026-09-01",
      end: "2026-09-05",
      fields: { environment: "staging" }
    };

    const sidebar = createTaskSidebar({
      task: t1,
      allTasks: [t1, t2, t3],
      categories,
      onSave,
      onClose
    });

    const listbox = sidebar.element.querySelector<HTMLElement>("#jantt-sidebar-fields-group .jantt-field-dropdown")!;
    const keyInput = sidebar.element.querySelector<HTMLInputElement>("#jantt-new-field-key")!;
    const valInput = sidebar.element.querySelector<HTMLInputElement>("#jantt-new-field-val")!;

    // Focusing existing row value shows all saved values across plan without hiding behind current value
    const tierRowInput = sidebar.element.querySelector<HTMLInputElement>('[data-field-val-key="tier"]')!;
    tierRowInput.dispatchEvent(new FocusEvent("focus"));
    expect(listbox.hidden).toBe(false);
    expect(Array.from(listbox.querySelectorAll<HTMLButtonElement>("[data-field-pick]")).map((b) => b.dataset.fieldPick)).toEqual([
      "gold",
      "silver"
    ]);
    listbox.querySelector<HTMLButtonElement>('[data-field-pick="silver"]')!.click();
    expect(tierRowInput.value).toBe("silver");
    expect(listbox.hidden).toBe(true);

    // Focusing new attribute name shows existing plan attributes excluding "tier" already on this task
    keyInput.dispatchEvent(new FocusEvent("focus"));
    expect(listbox.hidden).toBe(false);
    expect(Array.from(listbox.querySelectorAll<HTMLButtonElement>("[data-field-pick]")).map((b) => b.dataset.fieldPick)).toEqual([
      "environment",
      "owner"
    ]);

    // Typing filters matching attribute names while offering create option
    keyInput.value = "en";
    keyInput.dispatchEvent(new Event("input", { bubbles: true }));
    expect(Array.from(listbox.querySelectorAll<HTMLButtonElement>("[data-field-pick]")).map((b) => b.dataset.fieldPick)).toEqual([
      "environment",
      "en"
    ]);

    // Clicking "environment" selects it, moves to value input, and opens saved values for environment
    listbox.querySelector<HTMLButtonElement>('[data-field-pick="environment"]')!.click();
    expect(keyInput.value).toBe("environment");
    expect(listbox.hidden).toBe(false);
    expect(Array.from(listbox.querySelectorAll<HTMLButtonElement>("[data-field-pick]")).map((b) => b.dataset.fieldPick)).toEqual([
      "production",
      "staging"
    ]);

    // Pick "production" and click "+ Add" to promote row so we can also test keeping unmatched text on save
    listbox.querySelector<HTMLButtonElement>('[data-field-pick="production"]')!.click();
    expect(valInput.value).toBe("production");
    sidebar.element.querySelector<HTMLButtonElement>("#jantt-add-field-btn")!.click();

    // Now type a brand-new attribute name and value that match nothing, press Escape on dropdown, and keep text for Save
    const keyInput2 = sidebar.element.querySelector<HTMLInputElement>("#jantt-new-field-key")!;
    const valInput2 = sidebar.element.querySelector<HTMLInputElement>("#jantt-new-field-val")!;
    keyInput2.value = "region";
    keyInput2.dispatchEvent(new Event("input", { bubbles: true }));
    expect(listbox.hidden).toBe(false);
    keyInput2.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(listbox.hidden).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    valInput2.value = "eu-west-1";
    valInput2.dispatchEvent(new Event("input", { bubbles: true }));

    // Clicking Save directly commits both the added rows and the leftover typed attribute without needing "+ Add"
    sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-save")!.click();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        fields: {
          tier: "silver",
          environment: "production",
          region: "eu-west-1"
        }
      })
    );
  });

  it("provides colored category combobox, assignee combobox, and colored priority selector", () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const multiCategories = {
      dev: { label: "Engineering", color: "#3B82F6" },
      design: { label: "Design", color: "#EC4899" }
    };
    const t1: Task = { id: "t1", label: "Build", category: "dev", assignee: "p1", priority: "low", start: "2026-09-01", end: "2026-09-05" };
    const t2: Task = { id: "t2", label: "QA", category: "design", assignee: "External Lead", start: "2026-09-01", end: "2026-09-05" };
    const people = [{ id: "p1", name: "Sarah Chen", role: "Lead", teamId: "team1", color: "#10B981" }];
    const teams = [{ id: "team1", name: "Platform", color: "#0EA5E9" }];

    // Unit helpers verify category & assignee resolution
    const catOpts = collectPlanCategories(multiCategories, [t1, t2]);
    expect(catOpts.map((c) => c.label)).toEqual(["Design", "Engineering"]);
    expect(resolveCategoryChoice("engineering", multiCategories, [t1, t2])?.key).toBe("dev");
    const createdCat = resolveCategoryChoice("Security", multiCategories, [t1, t2]);
    expect(createdCat?.isNew).toBe(true);
    const updatedMap = ensureCategoryInMap(multiCategories, "Security", [t1, t2]);
    expect(updatedMap?.Security?.label).toBe("Security");
    expect(filterCategorySuggestions(catOpts, "des", true).matches.map((c) => c.key)).toEqual(["design"]);

    const assigneeOpts = collectPlanAssignees([t1, t2], people, teams);
    expect(assigneeOpts.map((a) => a.label)).toEqual(["External Lead", "Sarah Chen"]);
    expect(filterAssigneeSuggestions(assigneeOpts, "plat", true).matches.map((a) => a.value)).toEqual(["p1"]);
    expect(getTaskPriorityMeta("urgent").color).toBe("#F43F5E");

    const sidebar = createTaskSidebar({
      task: t1,
      allTasks: [t1, t2],
      categories: multiCategories,
      people,
      teams,
      onSave,
      onClose
    });

    // Category combobox shows selected color dot & tint and opens all colored categories on focus
    const catBox = sidebar.element.querySelector<HTMLElement>("#jantt-sidebar-category-box")!;
    const catInput = sidebar.element.querySelector<HTMLInputElement>("#jantt-sidebar-category")!;
    const catWrap = sidebar.element.querySelector<HTMLElement>("#jantt-sidebar-category-wrap")!;
    const catListbox = catWrap.querySelector<HTMLElement>(".jantt-field-dropdown")!;
    expect(catInput.value).toBe("Engineering");
    expect(catBox.style.getPropertyValue("--combo-accent")).toBe("#3B82F6");

    catInput.dispatchEvent(new FocusEvent("focus"));
    expect(catListbox.hidden).toBe(false);
    const catOptions = Array.from(catListbox.querySelectorAll<HTMLButtonElement>("[data-cat-pick]"));
    expect(catOptions.map((o) => o.querySelector(".jantt-status-opt-label")?.textContent?.trim())).toEqual([
      "Design",
      "Engineering"
    ]);
    expect(catOptions[0].style.getPropertyValue("--status-accent")).toBe("#EC4899");

    // Typing a brand-new category offers create badge and keeps text as the new category on save
    catInput.value = "Security";
    catInput.dispatchEvent(new Event("input", { bubbles: true }));
    expect(catListbox.querySelector(".is-create")?.textContent).toContain("+ New category");
    expect(catListbox.querySelector(".is-create")?.textContent).toContain("Security");

    // Assignee combobox lists members & existing task assignees on focus and keeps new typed assignee
    const assigneeInput = sidebar.element.querySelector<HTMLInputElement>("#jantt-sidebar-assignee")!;
    const assigneeWrap = sidebar.element.querySelector<HTMLElement>("#jantt-sidebar-assignee-wrap")!;
    const assigneeListbox = assigneeWrap.querySelector<HTMLElement>(".jantt-field-dropdown")!;
    expect(assigneeInput.value).toBe("Sarah Chen");

    assigneeInput.dispatchEvent(new FocusEvent("focus"));
    expect(catListbox.hidden).toBe(true); // cross-closed previous dropdown
    expect(assigneeListbox.hidden).toBe(false);
    expect(
      Array.from(assigneeListbox.querySelectorAll<HTMLButtonElement>("[data-assignee-pick]")).map((b) =>
        b.querySelector(".jantt-field-option-label")?.textContent
      )
    ).toEqual(["Unassigned (clear)", "External Lead", "Sarah Chen"]);

    assigneeInput.value = "Priya Nair";
    assigneeInput.dispatchEvent(new Event("input", { bubbles: true }));
    expect(assigneeListbox.querySelector(".is-create")?.textContent).toContain("+ Assign");

    // Colored Priority dropdown colors trigger & options
    const prioTrigger = sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-priority")!;
    const prioMenu = sidebar.element.querySelector<HTMLElement>("#jantt-sidebar-priority-picker .jantt-status-menu")!;
    expect(prioTrigger.style.getPropertyValue("--status-accent")).toBe("#475569");
    prioTrigger.click();
    expect(assigneeListbox.hidden).toBe(true);
    expect(prioMenu.hidden).toBe(false);
    const urgentOpt = prioMenu.querySelector<HTMLButtonElement>('[data-priority-opt="urgent"]')!;
    expect(urgentOpt.style.getPropertyValue("--status-accent")).toBe("#F43F5E");
    urgentOpt.click();
    expect(prioTrigger.style.getPropertyValue("--status-accent")).toBe("#F43F5E");

    sidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-save")!.click();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "Security",
        assignee: "Priya Nair",
        priority: "urgent"
      })
    );
  });

  it("assigns strictly unique collision-free colors across >16 categories, colliding entries, and undeclared tasks", () => {
    const collidingMap: Record<string, { label: string; color: string }> = {};
    for (let i = 0; i < 16; i++) {
      collidingMap[`cat_${i}`] = { label: `Category ${i}`, color: "#3B82F6" };
    }
    const tasks: Task[] = [
      { id: "u1", category: "Observability", start: "2026-09-01", end: "2026-09-02" },
      { id: "u2", category: "Billing", start: "2026-09-01", end: "2026-09-02" },
      { id: "u3", category: "Growth", start: "2026-09-01", end: "2026-09-02" }
    ];

    const opts = collectPlanCategories(collidingMap, tasks);
    expect(opts).toHaveLength(19);
    const colors = opts.map((c) => c.color.toLowerCase());
    expect(new Set(colors).size).toBe(19);

    // Filter suggestion for a brand-new category never collides with any existing OR undeclared color
    const suggestion = filterCategorySuggestions(opts, "Compliance", true);
    expect(suggestion.canCreate).toBe(true);
    expect(new Set(colors).has(suggestion.draftColor.toLowerCase())).toBe(false);

    // Resolving + persisting a newly typed category preserves that exact collision-free color
    const resolved = resolveCategoryChoice("Compliance", collidingMap, tasks);
    expect(resolved?.color).toBe(suggestion.draftColor);
    const nextMap = ensureCategoryInMap(collidingMap, "Compliance", tasks)!;
    expect(nextMap.Compliance?.color).toBe(suggestion.draftColor);
  });

  it("does not report unsaved changes when opening and closing a task without edits", () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const task: Task = {
      id: "t-untouched",
      label: "  Prepare Visa Packet  ",
      category: "Eng",
      start: "2026-12-01",
      end: "2026-12-05",
      assignee: "Ahmad Hassan",
      wbs: 1.2 as unknown as string,
      status: "in-progress",
      progress: 1,
      notes: "\nLine 1\r\nLine 2",
      tags: ["Backend"],
      fields: { priorityTier: "P1", points: 8 }
    };

    const sidebar = createTaskSidebar({
      task,
      allTasks: [task],
      categories: { eng: { label: "eng", color: "#3B82F6" } },
      people: [{ id: "ahmad", name: "Ahmad Hassan", username: "@ahmad" }],
      onSave,
      onClose
    });

    // Closing an untouched drawer must succeed immediately without showing the unsaved banner.
    expect(sidebar.requestDismiss()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    const notice = sidebar.element.querySelector<HTMLElement>("#jantt-sidebar-unsaved")!;
    expect(notice.style.display).toBe("none");

    // Re-opening and making a real edit must show the unsaved notice on dismiss.
    const onSave2 = vi.fn();
    const onClose2 = vi.fn();
    const dirtySidebar = createTaskSidebar({
      task,
      allTasks: [task],
      categories: { eng: { label: "eng", color: "#3B82F6" } },
      people: [{ id: "ahmad", name: "Ahmad Hassan", username: "@ahmad" }],
      onSave: onSave2,
      onClose: onClose2
    });
    const notesEl = dirtySidebar.element.querySelector<HTMLTextAreaElement>("#jantt-sidebar-notes")!;
    notesEl.value = "Actually edited notes";
    expect(dirtySidebar.requestDismiss()).toBe(false);
    expect(onClose2).not.toHaveBeenCalled();
    expect(dirtySidebar.element.querySelector<HTMLElement>("#jantt-sidebar-unsaved")!.style.display).toBe("flex");

    // Saving also reconciles stale 100% progress to completed.
    dirtySidebar.element.querySelector<HTMLButtonElement>("#jantt-sidebar-save")!.click();
    expect(onSave2).toHaveBeenCalledWith(
      expect.objectContaining({
        notes: "Actually edited notes",
        status: "completed"
      })
    );
  });
});

