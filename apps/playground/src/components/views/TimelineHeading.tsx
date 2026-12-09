import { useI18n } from "../../i18n/I18nProvider";
import React, { useMemo } from "react";
import { getDatePart, getStatusRegistry, isValidISODate, toEpochMinutes, type JanttData } from "@jantt/core";
import { isRowDone } from "../../board-statuses";

const MONTH_YEAR: Intl.DateTimeFormatOptions = { month: "short", year: "numeric", timeZone: "UTC" };

/**
 * Phone timeline heading. With `hideCounts` (the plan hides task counts from this view-only
 * viewer) it shows no "done / total" figure and no link to the health view.
 */
export function TimelineHeading({ data, onHealth, hideCounts = false }: { data: JanttData; onHealth: () => void; hideCounts?: boolean }) {
  const { t, formatDate } = useI18n();
  const summary = useMemo(() => {
    let total = 0, done = 0, start = "", end = "", minM = Infinity, maxM = -Infinity;
    const statusRegistry = getStatusRegistry(data);
    for (const task of data.tasks) {
      if (task._deleted) continue;
      total++;
      if (isRowDone(task, statusRegistry)) done++;
      if (isValidISODate(task.start)) {
        const m = toEpochMinutes(task.start);
        if (m < minM) { minM = m; start = getDatePart(task.start); }
      }
      if (isValidISODate(task.end)) {
        const m = toEpochMinutes(task.end);
        if (m > maxM) { maxM = m; end = getDatePart(task.end); }
      }
    }
    const from = start ? formatDate(start, MONTH_YEAR) : "";
    const to = end ? formatDate(end, MONTH_YEAR) : "";
    return { total, done, dates: from === to ? from : [from, to].filter(Boolean).join(" – ") };
  }, [data.tasks, formatDate]);
  const percent = summary.total ? Math.round(100 * summary.done / summary.total) : 0;
  return <header className="phone-timeline-heading">
    <div><h1>{t("view.timeline")}</h1><p>{summary.dates || t("timeline.projectSchedule")}</p></div>
    {!hideCounts && <button
      type="button"
      onClick={onHealth}
      aria-label={t("timeline.healthAria", { done: summary.done, total: summary.total })}
    >
      <i aria-hidden="true" style={{ "--complete": `${percent}%` } as React.CSSProperties} />
      <span><strong>{summary.done} / {summary.total}</strong> {t("timeline.complete")}</span>
    </button>}
  </header>;
}
