import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  type TimeScale,
  type TimeFormat,
  type LinkRoutingStyle,
  type RowHeightMode,
  type ThemeDefinition,
  type DayShadingConfig,
  type NormalizedDayShadingConfig,
  type TaskSortConfig,
  normalizeDayShadingConfig,
  normalizeTaskSort,
  themeManager
} from "@jantt/core";
import type { ActiveView } from "../types";
import { STORAGE_KEYS, AVAILABLE_THEMES } from "../constants";
import { storageService } from "../services/storage";

/** Theme ids reach share links, embed snippets and storage: only registered themes are accepted. */
function isKnownThemeId(themeId: unknown): themeId is string {
  return typeof themeId === "string" && Boolean(themeManager.getTheme(themeId));
}

interface UseGanttViewportOptions {
  initialTheme: string;
  initialScale: TimeScale;
  initialTimeFormat?: TimeFormat;
  onTimeFormatPersist?: (format: TimeFormat) => void;
  initialRouting: LinkRoutingStyle;
  initialRowHeightMode: RowHeightMode;
  initialRowHeight: number;
  initialCritical: boolean;
  initialBaselines: boolean;
  initialAutoCascade: boolean;
  initialDayShading?: DayShadingConfig;
  initialTaskSort?: TaskSortConfig | null;
  initialView: ActiveView;
}

export function useGanttViewport(options: UseGanttViewportOptions) {
  /** The user's own theme choice; the only theme that is persisted. */
  const [personalThemeId, setPersonalThemeId] = useState(() =>
    isKnownThemeId(options.initialTheme) ? options.initialTheme : AVAILABLE_THEMES[0].id
  );
  /** Session-only theme imposed by the open plan (e.g. a cloud room); never persisted. */
  const [planThemeId, setPlanThemeId] = useState<string | null>(null);
  const requestedThemeId = planThemeId ?? personalThemeId;
  const activeTheme = useMemo<ThemeDefinition>(() => {
    return themeManager.getTheme(requestedThemeId) ?? AVAILABLE_THEMES[0];
  }, [requestedThemeId]);
  const selectedThemeId = activeTheme.id;
  const [currentScale, setCurrentScale] = useState<TimeScale>(options.initialScale);
  const [timeFormat, setTimeFormatState] = useState<TimeFormat>(
    options.initialTimeFormat === "24h" ? "24h" : "12h"
  );
  const onTimeFormatPersistRef = useRef(options.onTimeFormatPersist);
  onTimeFormatPersistRef.current = options.onTimeFormatPersist;
  const setTimeFormat = useCallback((next: TimeFormat) => {
    const normalized: TimeFormat = next === "24h" ? "24h" : "12h";
    setTimeFormatState(normalized);
    if (onTimeFormatPersistRef.current) {
      onTimeFormatPersistRef.current(normalized);
    } else {
      storageService.setItem(STORAGE_KEYS.TIME_FORMAT, normalized);
    }
  }, []);
  const syncTimeFormat = useCallback((next: TimeFormat) => {
    setTimeFormatState(next === "24h" ? "24h" : "12h");
  }, []);
  const [currentDayWidth, setCurrentDayWidth] = useState<number | undefined>(() => {
    const raw = storageService.getItem<string>(STORAGE_KEYS.DAY_WIDTH);
    if (!raw) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  });
  const [linkRouting, setLinkRouting] = useState<LinkRoutingStyle>(options.initialRouting);
  const [rowHeightMode, setRowHeightMode] = useState<RowHeightMode>(options.initialRowHeightMode);
  const [rowHeight, setRowHeight] = useState<number>(options.initialRowHeight);
  const [showCriticalPath, setShowCriticalPath] = useState(options.initialCritical);
  const [hideNonCriticalTasks, setHideNonCriticalTasks] = useState(false);
  const [showBaselines, setShowBaselines] = useState(options.initialBaselines);
  const [autoCascade, setAutoCascade] = useState<boolean>(options.initialAutoCascade);
  const [dayShading, setDayShadingState] = useState<NormalizedDayShadingConfig>(() =>
    normalizeDayShadingConfig(options.initialDayShading)
  );
  const setDayShading = useCallback(
    (next: DayShadingConfig | ((prev: NormalizedDayShadingConfig) => DayShadingConfig)) => {
      setDayShadingState((prev) => normalizeDayShadingConfig(typeof next === "function" ? next(prev) : next));
    },
    []
  );
  const [taskSort, setTaskSortState] = useState<TaskSortConfig | null>(() =>
    normalizeTaskSort(options.initialTaskSort)
  );
  const setTaskSort = useCallback(
    (next: TaskSortConfig | null | ((prev: TaskSortConfig | null) => TaskSortConfig | null)) => {
      setTaskSortState((prev) => normalizeTaskSort(typeof next === "function" ? next(prev) : next));
    },
    []
  );
  const [activeView, setActiveViewState] = useState<ActiveView>(options.initialView);

  /** Explicit user choice: becomes the personal theme and drops any plan override. Unknown ids are ignored. */
  const setSelectedThemeId = useCallback((themeId: string) => {
    if (!isKnownThemeId(themeId)) return;
    setPersonalThemeId(themeId);
    setPlanThemeId(null);
  }, []);

  /** Applies a plan-provided theme for this session only (pass null to restore the personal theme). */
  const applyPlanTheme = useCallback((themeId: string | null) => {
    setPlanThemeId(isKnownThemeId(themeId) ? themeId : null);
  }, []);

  const setActiveView = useCallback((newView: ActiveView) => {
    setActiveViewState(newView);
    storageService.setItem(STORAGE_KEYS.VIEW, newView);
    try {
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("view", newView);
        window.history.replaceState(window.history.state, "", url.toString());
      }
    } catch {}
  }, []);

  const pendingPersist = useRef<(() => void) | null>(null);
  // Flush the latest committed settings even if navigation beats the debounce.
  useEffect(() => {
    const flush = () => {
      pendingPersist.current?.();
      pendingPersist.current = null;
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  // storageService never throws and keeps the newest value in memory when storage is full.
  useEffect(() => {
    pendingPersist.current = () => {
      storageService.setItem(STORAGE_KEYS.THEME, personalThemeId);
      storageService.setItem(STORAGE_KEYS.SCALE, currentScale);
      if (currentDayWidth !== undefined && Number.isFinite(currentDayWidth)) {
        storageService.setItem(STORAGE_KEYS.DAY_WIDTH, String(currentDayWidth));
      } else {
        storageService.removeItem(STORAGE_KEYS.DAY_WIDTH);
      }
      storageService.setItem(STORAGE_KEYS.ROUTING, linkRouting);
      storageService.setItem(STORAGE_KEYS.ROW_HEIGHT_MODE, rowHeightMode);
      storageService.setItem(STORAGE_KEYS.ROW_HEIGHT, String(rowHeight));
      storageService.setItem(STORAGE_KEYS.CRITICAL, String(showCriticalPath));
      storageService.setItem(STORAGE_KEYS.BASELINES, String(showBaselines));
      storageService.setItem(STORAGE_KEYS.AUTO_CASCADE, String(autoCascade));
      storageService.setItem(STORAGE_KEYS.DAY_SHADING, dayShading);
      if (taskSort) {
        storageService.setItem(STORAGE_KEYS.TASK_SORT, taskSort);
      } else {
        storageService.removeItem(STORAGE_KEYS.TASK_SORT);
      }
      storageService.setItem(STORAGE_KEYS.VIEW, activeView);
    };
    const timer = setTimeout(() => {
      pendingPersist.current?.();
      pendingPersist.current = null;
    }, 150);
    return () => clearTimeout(timer);
  }, [
    personalThemeId,
    currentScale,
    currentDayWidth,
    linkRouting,
    rowHeightMode,
    rowHeight,
    showCriticalPath,
    showBaselines,
    autoCascade,
    dayShading,
    taskSort,
    activeView
  ]);

  // Stable identity while nothing changed, so consumers' effects and memos do not churn.
  return useMemo(
    () => ({
      selectedThemeId,
      setSelectedThemeId,
      applyPlanTheme,
      activeTheme,
      currentScale,
      setCurrentScale,
      timeFormat,
      setTimeFormat,
      syncTimeFormat,
      currentDayWidth,
      setCurrentDayWidth,
      linkRouting,
      setLinkRouting,
      rowHeightMode,
      setRowHeightMode,
      rowHeight,
      setRowHeight,
      showCriticalPath,
      setShowCriticalPath,
      hideNonCriticalTasks,
      setHideNonCriticalTasks,
      showBaselines,
      setShowBaselines,
      autoCascade,
      setAutoCascade,
      dayShading,
      setDayShading,
      taskSort,
      setTaskSort,
      activeView,
      setActiveView
    }),
    [
      selectedThemeId,
      setSelectedThemeId,
      applyPlanTheme,
      activeTheme,
      currentScale,
      timeFormat,
      setTimeFormat,
      syncTimeFormat,
      currentDayWidth,
      linkRouting,
      rowHeightMode,
      rowHeight,
      showCriticalPath,
      hideNonCriticalTasks,
      showBaselines,
      autoCascade,
      dayShading,
      setDayShading,
      taskSort,
      setTaskSort,
      activeView,
      setActiveView
    ]
  );
}
