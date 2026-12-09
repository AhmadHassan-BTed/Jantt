import { useState, useRef, useCallback, useEffect, type SetStateAction } from "react";
import {
  type JanttData,
  type Task,
  type Person,
  type Team,
  type ValidationResult,
  validate,
  downloadCsv,
  syncTaskProgressAndStatus,
  reconcileTaskStatusAndProgress,
  getStatusRegistry,
  calculatePlanHash,
  compositeTimestampToMillis,
  readTimestamp
} from "@jantt/core";
import { compareGuardStamps, latestTaskStamp } from "../firebase/stale-copy-guard";
import { commandBus } from "../services/bus";
import { getPeerId } from "../utils";

/** Typing in the JSON editor is parsed/validated once the user pauses this long. */
export const EDITOR_PARSE_DEBOUNCE_MS = 250;

/** Identity and CRDT bookkeeping keys of a task; every other changed key gets a field stamp. */
const UNSTAMPED_TASK_KEYS = new Set(["id", "fieldTimestamps", "updatedAt", "updatedBy", "deletedAt"]);

interface UseEditorStateOptions {
  initialJson: string;
  initialParsed: JanttData | null;
  onPeopleChange?: (people: Person[]) => void;
  onTeamsChange?: (teams: Team[]) => void;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function hasOwn(obj: object | undefined, key: string): boolean {
  return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

/*
 * The helpers below order stamps as the room's stale-copy guard does (`compareGuardStamps`), not
 * as the merges do: a stamp more than an hour ahead of this device's clock (a teammate whose clock
 * runs fast) is the latest, not set aside. Every edit, deletion and revival made here is then
 * stamped after what it replaces in the guard's order, so the guard never refuses it as older.
 */

/** Field-wise newest of two timestamp maps, so stale copies can never move a stamp backwards. */
function mergeFieldTimestamps(
  older: Record<string, string> | undefined,
  newer: Record<string, string> | undefined
): Record<string, string> {
  const merged: Record<string, string> = { ...(newer || {}) };
  if (older) {
    for (const [field, ts] of Object.entries(older)) {
      if (compareGuardStamps(ts, merged[field]) > 0) merged[field] = ts;
    }
  }
  return merged;
}

/**
 * The stamp of an edit that replaces a value stamped `prior`: `compositeTs`, or just after `prior`
 * when that is not earlier (another device's clock ahead of this one, even by more than the hour
 * the merges allow). An edit then always stamps after the value it replaces, so the room's
 * stale-copy guard never takes it for an older copy (see `findOlderTaskValues`), and it wins over
 * that value in every merge while within that hour.
 */
export function stampAfter(compositeTs: string, prior: string | undefined, peerId: string): string {
  if (!prior || compareGuardStamps(compositeTs, prior) > 0) return compositeTs;
  const after = new Date(compositeTimestampToMillis(prior) + 1);
  return Number.isFinite(after.getTime()) ? `${after.toISOString()}#${peerId}` : compositeTs;
}

/** The later of two stamps (either may be missing). */
function laterStamp(a: string | undefined, b: string | undefined): string | undefined {
  return compareGuardStamps(a, b) >= 0 ? a : b;
}

/**
 * When `prev` deleted the task `id` that the commit has live (`before` is its copy in `prev`, if
 * any): the later of its task tombstone's `deletedAt` and its soft-deleted copy's time. An edit that
 * brings the task back is stamped after it, so it revives the task in every merge and the room's
 * stale-copy guard never takes it for a copy from before the deletion (see `findRevivedTasks`),
 * even on a device whose clock is behind the one that deleted it (by more than an hour too).
 */
function deletionStamp(prev: JanttData | null, id: string, before: Task | undefined): string | undefined {
  if (before && !before._deleted) return undefined;
  const tombstone = (prev?.meta?.tombstones as Record<string, { deletedAt?: unknown; entityType?: unknown } | undefined> | undefined)?.[id];
  const stone =
    tombstone && (tombstone.entityType === undefined || tombstone.entityType === "task") ? readTimestamp(tombstone.deletedAt) : undefined;
  const soft = before?._deleted ? readTimestamp(before.deletedAt) ?? readTimestamp(before.updatedAt) : undefined;
  return laterStamp(stone, soft);
}

export interface StampOptions {
  peerId: string;
  nowIso: string;
  /** Re-derive status <-> progress for tasks whose status or progress changed (chart edits). */
  syncStatusProgress: boolean;
}

/**
 * Records a tombstone in `meta.tombstones` for every live task of `prev` that `next` no longer
 * has and does not already mark deleted (`meta.tombstones` or `_deleted`). A task removed by
 * editing the JSON is then a deletion like one made in the chart (`deleteTasks`): it reaches
 * collaborators, and the room's stale-copy guard tells it apart from an older copy of the plan.
 *
 * Every such deletion is dated after the version of the task it removes (its latest stamp,
 * `latestTaskStamp`, see `stampAfter`): a tombstone `next` already holds that is not later (made
 * on a device whose clock is behind the one that last edited the task, or an older one a copy
 * carried in, applied through "Keep my changes") is dated anew. The deletion then wins over that
 * version in every merge (within the hour of clock skew the merges allow), and the room's
 * stale-copy guard never takes it for one from before it (see `findStaleDeletions`).
 */
function withDeletionTombstones(prev: JanttData | null, next: JanttData, compositeTs: string, peerId: string): JanttData {
  const prevTasks = prev?.tasks;
  if (!Array.isArray(prevTasks) || prevTasks.length === 0) return next;
  const nextIds = new Set((next.tasks || []).map((t) => t?.id));
  const existing = next.meta?.tombstones as Record<string, { deletedAt?: unknown; entityType?: unknown } | undefined> | undefined;
  let tombstones: Record<string, { deletedAt: string; entityType?: string }> | null = null;
  for (const task of prevTasks) {
    if (!task || typeof task.id !== "string" || task._deleted || nextIds.has(task.id)) continue;
    const record = hasOwn(existing, task.id) ? existing![task.id] : undefined;
    if (record && record.entityType !== undefined && record.entityType !== "task") continue;
    const latest = latestTaskStamp(task);
    if (record && compareGuardStamps(readTimestamp(record.deletedAt), latest) > 0) continue;
    tombstones ??= { ...(existing || {}) } as Record<string, { deletedAt: string; entityType?: string }>;
    tombstones[task.id] = { ...(record || {}), deletedAt: stampAfter(compositeTs, latest, peerId), entityType: "task" };
  }
  return tombstones ? { ...next, meta: { ...(next.meta || {}), tombstones } } : next;
}

/**
 * Stamps every locally changed task field with a fresh composite timestamp so the edit wins
 * last-writer-wins merges with collaborators (always later than the stamp of the value it
 * replaces, see `stampAfter`). Tasks without changes keep their identity.
 * Tasks removed since `prev` get a tombstone (see `withDeletionTombstones`).
 */
export function stampLocalChanges(
  prev: JanttData | null,
  next: JanttData,
  { peerId, nowIso, syncStatusProgress }: StampOptions
): JanttData {
  const compositeTs = `${nowIso}#${peerId}`;
  const prevTaskMap = new Map<string, Task>((prev?.tasks || []).map((t) => [t.id, t]));
  // The board's own statuses: a custom status keeps its meaning (a custom "done" stays at 100%).
  const registry = syncStatusProgress ? getStatusRegistry(next) : undefined;

  const tasks = (next.tasks || []).map((t) => {
    const before = prevTaskMap.get(t.id);
    // Untouched task (same object): nothing to stamp or sync. Keeps large commits cheap.
    if (before === t) return t;
    let current: Task = t;

    if (syncStatusProgress) {
      let synced: Partial<Task> | null = null;
      if (!before) {
        synced = reconcileTaskStatusAndProgress(t, registry);
      } else {
        const statusChanged = before.status !== t.status;
        const progressChanged = before.progress !== t.progress;
        if (statusChanged && !progressChanged) {
          synced = syncTaskProgressAndStatus({ status: t.status }, t, registry);
        } else if (!statusChanged && progressChanged) {
          synced = syncTaskProgressAndStatus({ progress: t.progress }, t, registry);
        } else if (statusChanged && progressChanged) {
          synced = reconcileTaskStatusAndProgress(t, registry);
        } else if (typeof t.progress === "number" && t.progress >= 1 && t.status !== "completed" && t.status !== "done") {
          synced = reconcileTaskStatusAndProgress(t, registry);
        }
      }
      if (synced) {
        const status = "status" in synced ? synced.status : t.status;
        const progress = "progress" in synced ? synced.progress : t.progress;
        if (status !== t.status || progress !== t.progress) {
          current = { ...t, status, progress };
        }
      }
    }

    const fieldTimestamps = mergeFieldTimestamps(before?.fieldTimestamps, current.fieldTimestamps);
    // Brought back after a deletion in `prev`: its stamps must follow that deletion too.
    const deletedAt = current._deleted ? undefined : deletionStamp(prev, t.id, before);
    let changed = !before;
    const fields = before ? new Set([...Object.keys(before), ...Object.keys(current)]) : Object.keys(current);
    for (const field of fields) {
      if (UNSTAMPED_TASK_KEYS.has(field)) continue;
      const value = current[field];
      if (before ? !sameValue(value, before[field]) : value !== undefined) {
        const prior = fieldTimestamps[field];
        fieldTimestamps[field] = stampAfter(compositeTs, deletedAt ? laterStamp(prior, deletedAt) : prior, peerId);
        changed = true;
      }
    }

    if (changed) {
      return { ...current, fieldTimestamps, updatedAt: nowIso, updatedBy: peerId };
    }
    if (!sameValue(fieldTimestamps, current.fieldTimestamps || {})) {
      return { ...current, fieldTimestamps };
    }
    return current;
  });

  return withDeletionTombstones(prev, { ...next, tasks }, compositeTs, peerId);
}

/** Bumps the plan revision and refreshes the content hash / sync metadata for a local commit. */
export function withCommitMeta(data: JanttData, peerId: string, nowIso: string): JanttData {
  const nextRevision = (data.meta?.revision || 0) + 1;
  const interim: JanttData = {
    ...data,
    meta: { ...data.meta, revision: nextRevision, updatedAt: nowIso }
  };
  const contentHash = calculatePlanHash(interim);
  return {
    ...interim,
    meta: {
      ...interim.meta,
      contentHash,
      sync: {
        ...(interim.meta?.sync || {}),
        revision: nextRevision,
        contentHash,
        updatedAt: nowIso,
        clientId: peerId
      }
    }
  };
}

/**
 * Resolves the task list of a commit against the current plan.
 * A commit that silently omits two or more live tasks is treated as a partial update (for
 * example a filtered view): omitted tasks are kept and new tasks are added. Tasks the commit
 * explicitly deletes (a new entry in `meta.tombstones`) are always removed. Soft-deleted
 * (`_deleted`) tasks a view left out are always kept.
 */
export function mergeCommittedTasks(
  master: Task[],
  updated: Task[],
  masterTombstones?: Record<string, { deletedAt: string }>,
  updatedTombstones?: Record<string, { deletedAt: string }>
): Task[] {
  const isExplicitlyDeleted = (id: string) =>
    hasOwn(updatedTombstones, id) &&
    (!hasOwn(masterTombstones, id) || updatedTombstones![id]?.deletedAt !== masterTombstones![id]?.deletedAt);

  const updatedMap = new Map(updated.map((t) => [t.id, t]));
  let silentlyMissing = 0;
  const droppedSoftDeleted: Task[] = [];
  for (const t of master) {
    if (updatedMap.has(t.id) || isExplicitlyDeleted(t.id)) continue;
    if (t._deleted) droppedSoftDeleted.push(t);
    else silentlyMissing++;
  }
  if (silentlyMissing <= 1) {
    // Views usually omit soft-deleted tasks; keep them so the deletion keeps propagating
    return droppedSoftDeleted.length > 0 ? [...updated, ...droppedSoftDeleted] : updated;
  }

  const masterIds = new Set<string>();
  const merged: Task[] = [];
  for (const t of master) {
    masterIds.add(t.id);
    const next = updatedMap.get(t.id);
    if (next) merged.push(next);
    else if (!isExplicitlyDeleted(t.id)) merged.push(t);
  }
  for (const t of updated) {
    if (!masterIds.has(t.id)) merged.push(t);
  }
  return merged;
}

export function useEditorState({
  initialJson,
  initialParsed,
  onPeopleChange,
  onTeamsChange
}: UseEditorStateOptions) {
  const [jsonText, setJsonTextState] = useState(initialJson);
  const [parsedData, setParsedDataState] = useState<JanttData | null>(initialParsed);
  const [validationResult, setValidationResult] = useState<ValidationResult & { syntaxError?: boolean }>(() =>
    validate(initialParsed || {})
  );
  const [copiedJson, setCopiedJson] = useState(false);
  const [isLiveSyncing, setIsLiveSyncing] = useState(false);
  const syncTimerRef = useRef<number | null>(null);
  const rawDraftRef = useRef<string | null>(null);
  const parseTimerRef = useRef<number | null>(null);

  const parsedDataRef = useRef(parsedData);
  parsedDataRef.current = parsedData;

  const onPeopleChangeRef = useRef(onPeopleChange);
  onPeopleChangeRef.current = onPeopleChange;
  const onTeamsChangeRef = useRef(onTeamsChange);
  onTeamsChangeRef.current = onTeamsChange;

  const cancelPendingParse = useCallback(() => {
    rawDraftRef.current = null;
    if (parseTimerRef.current !== null) {
      window.clearTimeout(parseTimerRef.current);
      parseTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelPendingParse();
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    };
  }, [cancelPendingParse]);

  const notifyRegistries = useCallback((data: JanttData) => {
    if (Array.isArray(data.people)) onPeopleChangeRef.current?.(data.people);
    if (Array.isArray(data.teams)) onTeamsChangeRef.current?.(data.teams);
  }, []);

  // External loads (project switch, remote merge, restore) supersede any half-typed edit
  const setParsedData = useCallback(
    (value: SetStateAction<JanttData | null>) => {
      cancelPendingParse();
      if (typeof value !== "function") parsedDataRef.current = value;
      setParsedDataState(value);
    },
    [cancelPendingParse]
  );

  const setJsonText = useCallback(
    (value: SetStateAction<string>) => {
      cancelPendingParse();
      setJsonTextState(value);
    },
    [cancelPendingParse]
  );

  /** Parses editor text; a syntax or schema error keeps the last valid plan on screen. */
  const applyEditorText = useCallback(
    (text: string) => {
      rawDraftRef.current = text;
      let parsed: JanttData;
      try {
        parsed = JSON.parse(text);
      } catch (err: any) {
        setValidationResult({
          valid: false,
          syntaxError: true,
          errors: [
            {
              path: "$",
              code: "SCHEMA_MISMATCH",
              message: `JSON Syntax Error: ${err.message}`,
              suggestion: "Fix syntax error (missing comma, unclosed bracket, or quote)."
            }
          ]
        });
        return false;
      }
      const val = validate(parsed);
      setValidationResult(val);
      if (!val.valid) return false;
      rawDraftRef.current = null;

      // Stamp edited fields so JSON edits survive merges with collaborators
      const before = parsedDataRef.current;
      const data = stampLocalChanges(before, parsed, {
        peerId: getPeerId(),
        nowIso: new Date().toISOString(),
        syncStatusProgress: true
      });
      parsedDataRef.current = data;
      setParsedDataState(data);
      notifyRegistries(data);
      if (before) commandBus.emit("LOCAL_EDIT", { before, after: data });
      return true;
    },
    [notifyRegistries]
  );

  const handleEditorChange = useCallback(
    (text: string) => {
      setJsonTextState(text);
      cancelPendingParse();
      rawDraftRef.current = text;
      parseTimerRef.current = window.setTimeout(() => {
        parseTimerRef.current = null;
        applyEditorText(text);
      }, EDITOR_PARSE_DEBOUNCE_MS);
    },
    [applyEditorText, cancelPendingParse]
  );

  const flushEditorDraft = useCallback((): boolean => {
    const draft = rawDraftRef.current;
    if (draft === null) return true;
    if (parseTimerRef.current !== null) window.clearTimeout(parseTimerRef.current);
    parseTimerRef.current = null;
    return applyEditorText(draft);
  }, [applyEditorText]);

  const handleChartCommit = useCallback((updated: JanttData) => {
    // A chart edit supersedes a half-typed JSON edit
    cancelPendingParse();
    const currentMaster = parsedDataRef.current;
    let finalData: JanttData = updated;
    if (currentMaster) {
      const tasks = mergeCommittedTasks(
        currentMaster.tasks || [],
        updated.tasks || [],
        currentMaster.meta?.tombstones,
        updated.meta?.tombstones
      );
      finalData = {
        ...currentMaster,
        ...updated,
        tasks,
        categories: updated.categories !== undefined ? updated.categories : currentMaster.categories,
        notes: updated.notes !== undefined ? updated.notes : currentMaster.notes,
        people: updated.people !== undefined ? updated.people : currentMaster.people,
        teams: updated.teams !== undefined ? updated.teams : currentMaster.teams,
        milestones: updated.milestones !== undefined ? updated.milestones : currentMaster.milestones,
        documents: updated.documents !== undefined ? updated.documents : currentMaster.documents,
        meta: updated.meta ? { ...currentMaster.meta, ...updated.meta } : currentMaster.meta
      };
    }

    const peerId = getPeerId();
    const nowIso = new Date().toISOString();
    const stamped = stampLocalChanges(currentMaster, finalData, { peerId, nowIso, syncStatusProgress: true });
    finalData = withCommitMeta(stamped, peerId, nowIso);

    parsedDataRef.current = finalData;
    setParsedDataState(finalData);
    notifyRegistries(finalData);

    try {
      const formatted = JSON.stringify(finalData, null, 2);
      setJsonTextState(formatted);
      setValidationResult(validate(JSON.parse(formatted)));
    } catch (err) {
      console.error("Failed to serialize JanttData to JSON:", err);
    }

    setIsLiveSyncing(true);
    if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(() => {
      setIsLiveSyncing(false);
    }, 1300);

    if (currentMaster) {
      commandBus.emit("LOCAL_COMMIT", { before: currentMaster, after: finalData });
    }
    return finalData;
  }, [cancelPendingParse, notifyRegistries]);

  const formatJson = useCallback(() => {
    try {
      const formatted = JSON.stringify(JSON.parse(jsonText), null, 2);
      cancelPendingParse();
      setJsonTextState(formatted);
      applyEditorText(formatted);
    } catch {
      // Ignore
    }
  }, [jsonText, cancelPendingParse, applyEditorText]);

  const handleCopyJson = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 2000);
    } catch {
      // Ignore
    }
  }, [jsonText]);

  const handleDownloadJson = useCallback(() => {
    const blob = new Blob([jsonText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `jantt-plan-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [jsonText]);

  const handleExportCsv = useCallback(() => {
    if (parsedData) {
      downloadCsv(parsedData, `jantt-schedule-${Date.now()}.csv`);
    }
  }, [parsedData]);

  return {
    jsonText,
    setJsonText,
    parsedData,
    setParsedData,
    validationResult,
    setValidationResult,
    copiedJson,
    isLiveSyncing,
    handleEditorChange,
    flushEditorDraft,
    handleChartCommit,
    formatJson,
    handleCopyJson,
    handleDownloadJson,
    handleExportCsv
  };
}
