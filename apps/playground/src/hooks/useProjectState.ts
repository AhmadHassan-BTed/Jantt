import { useState, useRef, useMemo, useCallback, useEffect } from "react";
import {
  type JanttData,
  type Person,
  type Team,
  type TimeScale,
  type ValidationResult,
  validate
} from "@jantt/core";
import {
  importMsProjectXml,
  importPrimaveraXer,
  importSpreadsheetCsv
} from "@jantt/interop";
import type { SavedProject } from "../types";
import { DEFAULT_TEMPLATE, STORAGE_KEYS } from "../constants";
import {
  createBlankPlan,
  loadSavedProjects,
  updateStoredProjects,
  generateId,
  cloneTemplateData,
  loadDefaultPlanData,
  purgeProjectStorage
} from "../utils";
import { storageService } from "../services/storage";
import { commandBus } from "../services/bus";
import { notice, errorNotice, type Notice } from "../notices";
import { translateNotice } from "../i18n/notices";
import { useI18n } from "../i18n/I18nProvider";

interface UseProjectStateOptions {
  initialProjects: SavedProject[];
  initialActiveId: string;
  parsedData: JanttData | null;
  setJsonText: (text: string) => void;
  setParsedData: (data: JanttData | null) => void;
  setValidationResult: (res: ValidationResult) => void;
  setPeople: (people: Person[]) => void;
  setTeams: (teams: Team[]) => void;
  setCurrentScale: (scale: TimeScale) => void;
  setShowCriticalPath: (val: boolean) => void;
  setShowBaselines: (val: boolean) => void;
  showToast: (msg: Notice, isErr?: boolean) => void;
  flushPendingSave?: () => void;
  onCreateCloudRoom?: (title: string, data: JanttData) => Promise<string | null>;
  onUpdateExistingRoom?: (roomId: string, data: JanttData) => Promise<boolean>;
  /**
   * This tab's acknowledged room state for a room plan (useRoomSync `getAcknowledgedState`): the
   * `etag` and `revision` the plan's data descends from in this tab. `saveProjectData` stores the
   * data with them, never with the stored values another tab may have advanced.
   */
  getRoomSyncState?: (projectId: string) => { etag: string | null; revision: number } | null | undefined;
}

/**
 * Mirrors the active plan in the address bar. A room's editor secret is never written there:
 * anyone the URL is copied to would get editor rights.
 */
function syncUrlForProject(project?: SavedProject) {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    ["url", "data", "name", "plan", "cloud"].forEach((key) => url.searchParams.delete(key));
    if (project?.source === "room" && project.roomId) {
      url.searchParams.set("room", project.roomId);
    } else {
      url.searchParams.delete("room");
    }
    url.hash = "";
    window.history.replaceState(null, "", url.toString());
  } catch {}
}

function deepCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Retitles a plan copy that this hook owns (callers pass a deep copy, never live data). */
function withTitle(copy: JanttData, title: string): JanttData {
  return { ...copy, meta: { ...(copy.meta || {}), title } };
}

export function useProjectState({
  initialProjects,
  initialActiveId,
  parsedData,
  setJsonText,
  setParsedData,
  setValidationResult,
  setPeople,
  setTeams,
  setCurrentScale,
  setShowCriticalPath,
  setShowBaselines,
  showToast,
  flushPendingSave,
  onCreateCloudRoom,
  onUpdateExistingRoom,
  getRoomSyncState
}: UseProjectStateOptions) {
  const { t } = useI18n();
  const [customProjects, setCustomProjects] = useState<SavedProject[]>(initialProjects);
  const [activeProjectId, setActiveProjectId] = useState<string>(initialActiveId);
  const customProjectsRef = useRef(customProjects);
  customProjectsRef.current = customProjects;
  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const parsedDataRef = useRef(parsedData);
  parsedDataRef.current = parsedData;

  const flushPendingSaveRef = useRef(flushPendingSave);
  flushPendingSaveRef.current = flushPendingSave;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const getRoomSyncStateRef = useRef(getRoomSyncState);
  getRoomSyncStateRef.current = getRoomSyncState;
  const [showAddPlanModal, setShowAddPlanModal] = useState(false);
  const [newPlanTitle, setNewPlanTitle] = useState("");
  const [newPlanTemplateType, setNewPlanTemplateType] = useState<"blank" | "master" | "clone">("blank");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeProject = useMemo(() => {
    return customProjects.find((p) => p.id === activeProjectId);
  }, [customProjects, activeProjectId]);

  const currentProjectName = useMemo(() => {
    if (activeProjectId === "default") return DEFAULT_TEMPLATE.name;
    return activeProject?.name || parsedData?.meta?.title || t("app.projectPlanName");
  }, [activeProjectId, activeProject, parsedData, t]);

  // Persist and announce every active-plan change, whichever code path made it
  const previousActiveIdRef = useRef<string | null>(null);
  useEffect(() => {
    storageService.setItem(STORAGE_KEYS.ACTIVE_PROJECT_ID, activeProjectId);
    const previousId = previousActiveIdRef.current;
    previousActiveIdRef.current = activeProjectId;
    if (previousId !== null && previousId !== activeProjectId) {
      commandBus.emit("ACTIVE_PROJECT_CHANGED", { projectId: activeProjectId, previousId });
    }
  }, [activeProjectId]);

  // Another tab changed the plan list: adopt it so this tab never writes a stale list back
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== STORAGE_KEYS.CUSTOM_PROJECTS) return;
      const fresh = loadSavedProjects();
      customProjectsRef.current = fresh;
      setCustomProjects(fresh);
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  /**
   * Applies one list mutation to both browser storage (read-modify-write of the latest stored
   * list) and React state. Returns false when the list could not be stored durably.
   */
  const commitProjects = useCallback((mutate: (projects: SavedProject[]) => SavedProject[]): boolean => {
    const ok = updateStoredProjects(mutate);
    customProjectsRef.current = mutate(customProjectsRef.current);
    setCustomProjects((prev) => mutate(prev));
    if (!ok) showToastRef.current(notice("app.storageFull"), true);
    return ok;
  }, []);

  /** Loads plan data into the editor, people/teams registries and view toggles. */
  const loadIntoEditor = useCallback(
    (data: JanttData) => {
      const formatted = JSON.stringify(data, null, 2);
      setJsonText(formatted);
      let parsed: JanttData | null = null;
      try {
        parsed = JSON.parse(formatted);
      } catch {
        parsed = null;
      }
      const val = validate(parsed || {});
      setValidationResult(val);
      if (!parsed || !val.valid) {
        setParsedData(null);
        return;
      }
      setParsedData(parsed);
      setPeople(parsed.people || []);
      setTeams(parsed.teams || []);
      if (parsed.meta?.scale) setCurrentScale(parsed.meta.scale);
      if (parsed.meta?.showBaselines !== undefined) setShowBaselines(parsed.meta.showBaselines);
      if (parsed.meta?.showCriticalPath !== undefined) setShowCriticalPath(parsed.meta.showCriticalPath);
    },
    [
      setJsonText,
      setParsedData,
      setValidationResult,
      setPeople,
      setTeams,
      setCurrentScale,
      setShowCriticalPath,
      setShowBaselines
    ]
  );

  /**
   * Makes a plan the active one. Pending edits of the outgoing plan are flushed first so they
   * are written to the plan they belong to.
   */
  const activateProject = useCallback(
    (projectId: string, data: JanttData, project?: SavedProject) => {
      flushPendingSaveRef.current?.();
      activeProjectIdRef.current = projectId;
      setActiveProjectId(projectId);
      syncUrlForProject(project);
      loadIntoEditor(data);
    },
    [loadIntoEditor]
  );

  /** Adds a new local plan to the list and opens it. */
  const addAndOpenProject = useCallback(
    (newProj: SavedProject) => {
      commitProjects((list) => [newProj, ...list.filter((p) => p.id !== newProj.id)]);
      activateProject(newProj.id, newProj.data, newProj);
    },
    [commitProjects, activateProject]
  );

  const handleSelectProject = useCallback(
    (projectId: string) => {
      // Flush before reading the target: re-selecting the open plan must load the edits just
      // saved, not the older stored copy (which the next autosave would write back)
      flushPendingSaveRef.current?.();
      if (projectId === "default") {
        activateProject("default", loadDefaultPlanData());
        return;
      }
      const found =
        customProjectsRef.current.find((p) => p.id === projectId) ||
        loadSavedProjects().find((p) => p.id === projectId);
      if (!found) {
        showToastRef.current(notice("app.planGone"), true);
        activateProject("default", loadDefaultPlanData());
        return;
      }
      activateProject(projectId, found.data, found);
    },
    [activateProject]
  );

  const handleOpenAddPlanModal = useCallback(() => {
    setNewPlanTitle(t("app.customPlanName", { count: customProjects.length + 1 }));
    setNewPlanTemplateType("blank");
    setShowAddPlanModal(true);
  }, [customProjects.length, t]);

  const handleCreateNewPlan = useCallback(
    async (
      customTitle?: string,
      customTemplateType?: "blank" | "master" | "clone",
      destination: "local" | "new_room" | "existing_room" = "local",
      targetRoomId?: string
    ) => {
      const title = (customTitle !== undefined ? customTitle : newPlanTitle).trim();
      if (!title) return;

      const templateType = customTemplateType || newPlanTemplateType;

      let data: JanttData;
      if (templateType === "blank") {
        data = createBlankPlan(title);
      } else if (templateType === "master") {
        data = withTitle(cloneTemplateData(), title);
      } else {
        const source = parsedDataRef.current;
        data = source ? withTitle(deepCopy(source), title) : createBlankPlan(title);
      }

      if (destination === "new_room") {
        if (onCreateCloudRoom) {
          setShowAddPlanModal(false);
          await onCreateCloudRoom(title, data);
          return;
        }
      } else if (destination === "existing_room" && targetRoomId) {
        if (onUpdateExistingRoom) {
          setShowAddPlanModal(false);
          await onUpdateExistingRoom(targetRoomId, data);
          return;
        }
      }

      // Default Destination: "local"
      const newProj: SavedProject = {
        id: generateId("plan"),
        name: title,
        updatedAt: new Date().toISOString(),
        data,
        source: "local"
      };
      addAndOpenProject(newProj);
      setShowAddPlanModal(false);
      showToast(notice("app.createdLocalPlan", { name: newProj.name }));
    },
    [newPlanTitle, newPlanTemplateType, onCreateCloudRoom, onUpdateExistingRoom, addAndOpenProject, showToast]
  );

  const handleForkToLocalPlan = useCallback(() => {
    const activeProj = customProjectsRef.current.find((p) => p.id === activeProjectIdRef.current);
    if (!activeProj) return;

    const forkedName = `${activeProj.name}${" (Editable Copy)"}`;
    const newProj: SavedProject = {
      id: generateId("plan"),
      name: forkedName,
      updatedAt: new Date().toISOString(),
      data: withTitle(deepCopy(parsedDataRef.current || activeProj.data), forkedName),
      source: "local"
    };
    addAndOpenProject(newProj);
    showToast(notice("app.createdLocalCopy", { name: newProj.name }));
  }, [addAndOpenProject, showToast]);

  const handleCreateLocalCopyFromData = useCallback(
    (title: string, data: JanttData) => {
      const localCopySuffix = " (Local Copy)";
      const copyTitle = title.endsWith(localCopySuffix) ? title : `${title}${localCopySuffix}`;
      const newProj: SavedProject = {
        id: generateId("plan"),
        name: copyTitle,
        updatedAt: new Date().toISOString(),
        data: withTitle(deepCopy(data), copyTitle),
        source: "local"
      };
      addAndOpenProject(newProj);
      showToast(notice("app.savedOfflineCopy", { name: copyTitle }));
    },
    [addAndOpenProject, showToast]
  );

  const handleRenameProject = useCallback(
    (projectId: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      const updatedAt = new Date().toISOString();
      commitProjects((list) =>
        list.map((p) =>
          p.id === projectId
            ? {
                ...p,
                name: trimmed,
                data: p.data ? { ...p.data, meta: { ...(p.data.meta || {}), title: trimmed } } : p.data,
                updatedAt
              }
            : p
        )
      );

      const current = parsedDataRef.current;
      if (activeProjectIdRef.current === projectId && current) {
        const updatedActiveData = {
          ...current,
          meta: { ...(current.meta || {}), title: trimmed }
        };
        setParsedData(updatedActiveData);
        setJsonText(JSON.stringify(updatedActiveData, null, 2));
        commandBus.emit("LOCAL_EDIT", { before: current, after: updatedActiveData });
      }
      showToast(notice("app.renamedPlan", { name: trimmed }));
    },
    [commitProjects, setParsedData, setJsonText, showToast]
  );

  const handleDuplicateProject = useCallback(
    (projectId: string) => {
      // The active plan is duplicated from the editor so unsaved edits are included
      const isActive = projectId === activeProjectIdRef.current && parsedDataRef.current;
      let sourceData: JanttData | null = isActive ? parsedDataRef.current : null;
      let baseName = "Plan";
      if (projectId === "default") {
        sourceData = sourceData || loadDefaultPlanData();
        baseName = DEFAULT_TEMPLATE.name;
      } else {
        const found = customProjectsRef.current.find((p) => p.id === projectId);
        if (found) {
          sourceData = sourceData || found.data;
          baseName = found.name;
        }
      }
      if (!sourceData) return;

      const copyTitle = `${baseName}${" (Copy)"}`;
      const newProj: SavedProject = {
        id: generateId("plan"),
        name: copyTitle,
        updatedAt: new Date().toISOString(),
        data: withTitle(deepCopy(sourceData), copyTitle),
        source: "local"
      };
      addAndOpenProject(newProj);
      showToast(notice("app.duplicatedPlan", { name: copyTitle }));
    },
    [addAndOpenProject, showToast]
  );

  /**
   * Removes a plan from this device. Asks for confirmation unless `options.confirm` is false
   * (for flows that already confirmed, or that keep the plan elsewhere, e.g. a move to the cloud).
   */
  const handleDeleteProject = useCallback(
    (projectId: string, options?: { confirm?: boolean }) => {
      if (projectId === "default") return;
      const projToDelete = customProjectsRef.current.find((p) => p.id === projectId);
      const name = projToDelete?.name || projectId;
      const isRoom = projToDelete?.source === "room";
      const promptMsg = isRoom
        ? notice("app.deleteRoomCopyPrompt", { name })
        : notice("app.deletePlanPrompt", { name });
      if (options?.confirm !== false && !window.confirm(translateNotice(promptMsg, t))) return;

      // Switch away first (this flushes pending edits), then remove the plan and its storage
      if (activeProjectIdRef.current === projectId) {
        activateProject("default", loadDefaultPlanData());
      }
      commitProjects((list) => list.filter((p) => p.id !== projectId));
      purgeProjectStorage(projectId);
      showToast(isRoom ? notice("app.removedOfflineCopy", { name }) : notice("app.deletedLocalPlan", { name }));
    },
    [activateProject, commitProjects, showToast, t]
  );

  const handleImportFile = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onerror = () => {
        showToast(notice("app.fileReadFailed", { name: file.name }), true);
      };
      reader.onload = (event) => {
        try {
          const content = event.target?.result as string;
          let parsed: JanttData;
          const lowerName = file.name.toLowerCase();

          if (lowerName.endsWith(".xml")) {
            parsed = importMsProjectXml(content);
          } else if (lowerName.endsWith(".xer")) {
            parsed = importPrimaveraXer(content);
          } else if (lowerName.endsWith(".csv")) {
            parsed = importSpreadsheetCsv(content);
          } else {
            parsed = JSON.parse(content);
          }

          const val = validate(parsed);
          if (!val.valid) {
            const shown = val.errors.slice(0, 3).flatMap((err, index): Notice[] => [
              index ? " | " : "", `${err.path}: `, notice(`editor.diagnostics.${err.code}`)
            ]);
            const more = val.errors.length > 3 ? notice("app.moreErrors", { count: val.errors.length - 3 }) : "";
            showToast(notice("app.importValidationFailed", { name: file.name, errors: [...shown, more] }), true);
            return;
          }

          const cleanBase = file.name.replace(/\.(json|xml|xer|csv)$/i, "");
          const newProj: SavedProject = {
            id: generateId("proj"),
            name: parsed.meta?.title || cleanBase,
            updatedAt: new Date().toISOString(),
            data: parsed,
            source: "local"
          };
          addAndOpenProject(newProj);
          showToast(notice("app.imported", { name: newProj.name }));
        } catch (err: any) {
          const error = err instanceof SyntaxError ? notice("editor.diagnostics.JSON_SYNTAX") : errorNotice(err, String(err));
          showToast(notice("app.parseFailed", { name: file.name, error }), true);
        }
      };
      reader.readAsText(file);
    },
    [addAndOpenProject, showToast]
  );

  const handleImportJsonFile = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) handleImportFile(file);
    },
    [handleImportFile]
  );

  /**
   * Reverts the active plan to its last saved state, discarding unsaved edits. The default plan
   * is persisted like any other plan, so it reverts to its saved copy (the built-in template
   * only when it was never saved), never silently wiping saved work.
   */
  const handleResetActiveProject = useCallback(() => {
    const projectId = activeProjectIdRef.current;
    const target =
      projectId === "default"
        ? loadDefaultPlanData()
        : customProjectsRef.current.find((p) => p.id === projectId)?.data;
    if (!target) return;
    const before = parsedDataRef.current;
    loadIntoEditor(deepCopy(target));
    if (before) {
      // Recorded like any local edit, so Ctrl+Z brings the discarded changes back
      commandBus.emit("LOCAL_COMMIT", { before, after: target });
      showToast(notice("app.resetDone"));
    }
  }, [loadIntoEditor, showToast]);

  /**
   * Persists a plan's data. Returns false when it could not be stored durably.
   *
   * A room plan's stored `etag`/`revision` name the room state its data contains (see
   * useRoomSync `acknowledge`). The stored list is read-modify-written, so its values may be
   * another tab's: the data is written with this tab's own acknowledged state instead (when
   * `getRoomSyncState` is wired). When this tab has none, the pair is cleared, so the next load
   * treats the copy as one of unknown origin (compared with the room and asked about) rather
   * than as an edit of a state it never had.
   */
  const saveProjectData = useCallback((projectId: string, data: JanttData): boolean => {
    const updatedAt = new Date().toISOString();
    const readRoomState = getRoomSyncStateRef.current;
    const roomState = readRoomState ? readRoomState(projectId) ?? null : null;
    const withData = (p: SavedProject): SavedProject => {
      if (p.source !== "room" || !readRoomState) return { ...p, data, updatedAt };
      return roomState
        ? { ...p, data, updatedAt, etag: roomState.etag ?? undefined, revision: roomState.revision }
        : { ...p, data, updatedAt, etag: undefined };
    };
    // Only plans that still exist are updated: never resurrect a removed plan
    const apply = (list: SavedProject[]) => list.map((p) => (p.id === projectId ? withData(p) : p));
    const ok = updateStoredProjects(apply);
    customProjectsRef.current = apply(customProjectsRef.current);
    setCustomProjects((prev) => apply(prev));
    return ok;
  }, []);

  return {
    customProjects,
    setCustomProjects,
    activeProjectId,
    setActiveProjectId,
    activeProject,
    currentProjectName,
    showAddPlanModal,
    setShowAddPlanModal,
    newPlanTitle,
    setNewPlanTitle,
    newPlanTemplateType,
    setNewPlanTemplateType,
    fileInputRef,
    handleSelectProject,
    handleOpenAddPlanModal,
    handleCreateNewPlan,
    handleForkToLocalPlan,
    handleCreateLocalCopyFromData,
    handleRenameProject,
    handleDuplicateProject,
    handleDeleteProject,
    handleImportFile,
    handleImportJsonFile,
    handleResetActiveProject,
    saveProjectData
  };
}
