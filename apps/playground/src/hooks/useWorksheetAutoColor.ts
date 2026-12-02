import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_AUTO_COLOR_CONFIG,
  normalizeAutoColorConfig,
  type AutoColorConfig,
  type AutoColorStrategy,
  type JanttData
} from "@jantt/core";
import { PROJECT_SCOPED_KEY_PREFIXES } from "../constants";
import { storageService } from "../services/storage";

/** Per-worksheet localStorage override key used ONLY for read-only / viewer sessions. */
export function autoColorStorageKey(projectId: string): string {
  return `${PROJECT_SCOPED_KEY_PREFIXES.AUTO_COLOR}${projectId || "default"}`;
}

/**
 * Loads the worksheet's Auto-Color setting:
 * - On writable plans, `data.meta.autoColor` on the sheet itself is authoritative.
 * - On read-only viewer sessions, falls back to the user's worksheet-scoped local override.
 * Never reads global or account-level storage.
 */
export function loadWorksheetAutoColor(
  projectId: string,
  metaAutoColor?: AutoColorConfig,
  isReadOnly = false
): Required<AutoColorConfig> {
  if (isReadOnly) {
    const localViewerOverride = storageService.getItem<unknown>(autoColorStorageKey(projectId));
    if (localViewerOverride !== null && localViewerOverride !== undefined && typeof localViewerOverride === "object") {
      return normalizeAutoColorConfig(localViewerOverride);
    }
  }
  if (metaAutoColor) {
    return normalizeAutoColorConfig(metaAutoColor);
  }
  return { ...DEFAULT_AUTO_COLOR_CONFIG };
}

/** Returns a new plan with updated `meta.autoColor` (cleanly omitting it when `strategy === "off"`). */
export function applyAutoColorToPlanMeta(plan: JanttData, config: AutoColorConfig): JanttData {
  const normalized = normalizeAutoColorConfig(config);
  const prevMeta = plan.meta && typeof plan.meta === "object" ? plan.meta : {};
  const nextMeta = { ...prevMeta };
  if (normalized.strategy === "off") {
    delete nextMeta.autoColor;
  } else {
    nextMeta.autoColor = normalized;
  }
  return { ...plan, meta: nextMeta };
}

export interface WorksheetAutoColorControls {
  autoColor: Required<AutoColorConfig>;
  setAutoColor: (next: AutoColorConfig | ((prev: Required<AutoColorConfig>) => AutoColorConfig)) => void;
  setAutoColorStrategy: (strategy: AutoColorStrategy) => void;
  setAutoColorMuteCompleted: (muteCompleted: boolean) => void;
}

/**
 * Manages non-destructive Auto-Color state as a worksheet/sheet property (`data.meta.autoColor`).
 * Writable updates persist straight into the active sheet's `meta.autoColor` (and undo/export/rooms),
 * while read-only room viewers store temporary lenses strictly per `activeProjectId`.
 */
export function useWorksheetAutoColor(
  projectId: string,
  parsedData: JanttData | null,
  commitPlan: (next: JanttData) => JanttData | null | void,
  isReadOnly = false
): WorksheetAutoColorControls {
  const metaAutoColor = parsedData?.meta?.autoColor;
  const parsedDataRef = useRef(parsedData);
  parsedDataRef.current = parsedData;
  const commitPlanRef = useRef(commitPlan);
  commitPlanRef.current = commitPlan;
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;
  const isReadOnlyRef = useRef(isReadOnly);
  isReadOnlyRef.current = isReadOnly;

  const [viewerOverrides, setViewerOverrides] = useState<{
    projectId: string;
    config: Required<AutoColorConfig>;
  }>(() => ({
    projectId,
    config: loadWorksheetAutoColor(projectId, metaAutoColor, isReadOnly)
  }));

  useEffect(() => {
    setViewerOverrides({
      projectId,
      config: loadWorksheetAutoColor(projectId, metaAutoColor, isReadOnly)
    });
  }, [projectId, metaAutoColor, isReadOnly]);

  const activeAutoColor = useMemo<Required<AutoColorConfig>>(() => {
    if (!isReadOnly) {
      return loadWorksheetAutoColor(projectId, metaAutoColor, false);
    }
    if (viewerOverrides.projectId === projectId) {
      return viewerOverrides.config;
    }
    return loadWorksheetAutoColor(projectId, metaAutoColor, true);
  }, [isReadOnly, projectId, metaAutoColor, viewerOverrides]);

  const activeAutoColorRef = useRef(activeAutoColor);
  activeAutoColorRef.current = activeAutoColor;

  const setAutoColor = useCallback(
    (next: AutoColorConfig | ((prev: Required<AutoColorConfig>) => AutoColorConfig)) => {
      const targetId = projectIdRef.current;
      const base = activeAutoColorRef.current;
      const rawNext = typeof next === "function" ? next(base) : next;
      const normalized = normalizeAutoColorConfig(rawNext);

      if (isReadOnlyRef.current) {
        storageService.setItem(autoColorStorageKey(targetId), normalized);
        setViewerOverrides({ projectId: targetId, config: normalized });
        return;
      }

      storageService.removeItem(autoColorStorageKey(targetId));
      const latestPlan = parsedDataRef.current;
      if (latestPlan) {
        commitPlanRef.current(applyAutoColorToPlanMeta(latestPlan, normalized));
      }
    },
    []
  );

  const setAutoColorStrategy = useCallback(
    (strategy: AutoColorStrategy) => {
      setAutoColor((prev) => ({ ...prev, strategy }));
    },
    [setAutoColor]
  );

  const setAutoColorMuteCompleted = useCallback(
    (muteCompleted: boolean) => {
      setAutoColor((prev) => ({ ...prev, muteCompleted }));
    },
    [setAutoColor]
  );

  return useMemo(
    () => ({
      autoColor: activeAutoColor,
      setAutoColor,
      setAutoColorStrategy,
      setAutoColorMuteCompleted
    }),
    [activeAutoColor, setAutoColor, setAutoColorStrategy, setAutoColorMuteCompleted]
  );
}
