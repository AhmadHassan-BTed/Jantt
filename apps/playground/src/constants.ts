import { themeManager, type JanttData } from "@jantt/core";
import type { SavedProject, AutoSaveInterval } from "./types";
import masterTemplateFixture from "../../../examples/master-template.json";

/**
 * Built-in read-only template. Never hand `DEFAULT_TEMPLATE.data` to editor state directly:
 * use `cloneTemplateData()` / `loadDefaultPlanData()` from utils so edits cannot mutate it.
 */
export const DEFAULT_TEMPLATE: SavedProject = {
  id: "default",
  name: "Master Specification & Benchmark Cheatsheet",
  updatedAt: "2026-08-31T00:00:00.000Z",
  data: masterTemplateFixture as JanttData
};

export const AVAILABLE_THEMES = themeManager.getAllThemes();

export const PRIORITY_ORDER: Record<string, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
  "": 0
};

export const STORAGE_KEYS = {
  CUSTOM_PROJECTS: "jantt_custom_projects",
  ACTIVE_PROJECT_ID: "jantt_active_project_id",
  /** Legacy single slot shared by every plan. Read once for migration, never written. */
  ACTIVE_JSON: "jantt_saved_json",
  /** Persisted edits of the built-in default plan (only the default plan reads/writes it). */
  DEFAULT_PLAN: "jantt_default_plan",
  THEME: "jantt_saved_theme",
  SCALE: "jantt_saved_scale",
  TIME_FORMAT: "jantt_saved_time_format",
  DAY_WIDTH: "jantt_saved_day_width",
  GANTT_SCROLL: "jantt_gantt_scroll",
  CANVAS_STATE: "jantt_canvas_state",
  TASKS_VIEW_STATE: "jantt_tasks_view_state",
  KANBAN_VIEW_STATE: "jantt_kanban_view_state",
  SUMMARY_VIEW_STATE: "jantt_summary_view_state",
  NOTES_VIEW_STATE: "jantt_notes_view_state",
  ROUTING: "jantt_saved_routing",
  ROW_HEIGHT_MODE: "jantt_saved_row_height_mode",
  ROW_HEIGHT: "jantt_saved_row_height",
  CRITICAL: "jantt_saved_critical",
  BASELINES: "jantt_saved_baselines",
  DAY_SHADING: "jantt_saved_day_shading",
  TASK_SORT: "jantt_saved_task_sort",
  VIEW: "jantt_saved_view",
  SIDEBAR_COLLAPSED: "jantt_saved_sidebar_collapsed",
  SIDEBAR_WIDTH: "jantt_saved_sidebar_width",
  KANBAN_SORT: "jantt_kanban_sort",
  PERSON_FILTER: "jantt_person_filter",
  DATE_FILTER_MODE: "jantt_date_filter_mode",
  COMPLETED_FILTER_MODE: "jantt_completed_filter_mode",
  EXCLUSION_BEHAVIOR: "jantt_exclusion_behavior",
  AUTOSAVE_INTERVAL: "jantt_autosave_interval",
  AUTO_CASCADE: "jantt_saved_auto_cascade",
  ROOM_SECRET_KEYS: "jantt_room_secret_keys",
  PEER_ID: "jantt_peer_id",
  DATE_FILTER_DETAILS: "jantt_date_filter_details",
  DISMISS_ORIENTATION_BANNER: "jantt_dismiss_orientation_banner",
  APP_BETA_POPUP_SEEN_AT: "jantt_app_beta_popup_seen_at",
  APP_BANNER_DISMISSED_AT: "jantt_app_banner_dismissed_at",
  GH_ACCESS_TOKEN: "jantt_gh_access_token",
  AUTH_REDIRECT_PENDING: "jantt_auth_redirect_pending",
  COPILOT_PROVIDER: "jantt_copilot_provider",
  COPILOT_MODEL: "jantt_copilot_model",
  COPILOT_TEMPERATURE: "jantt_copilot_temperature",
  /** Prefix for quarantined, unreadable project-list entries (suffix: content hash). */
  CORRUPT_PROJECTS_PREFIX: "jantt_custom_projects_corrupt_"
};

/** Reason recorded on version-history entries written by autosave (thinned first when space runs out). */
export const AUTO_SAVE_SNAPSHOT_REASON = "Auto-Save";

/** Per-project storage key prefixes; the project id is appended. Purged when a plan is removed. */
export const PROJECT_SCOPED_KEY_PREFIXES = {
  SNAPSHOTS: "jantt_snapshots_",
  ACTIVE_NOTE: "jantt_active_note_id_",
  AUTO_COLOR: "jantt_auto_color_",
  CATEGORY_FILTER: "jantt_category_filter_",
  ATTRIBUTE_FILTER: "jantt_attribute_filter_",
  EXCLUSIONS: "jantt_exclusions_"
} as const;

export const AUTOSAVE_OPTIONS: { id: AutoSaveInterval; label: string; desc: string; recommended?: boolean }[] = [
  { id: "5s", label: "5 Seconds", desc: "Recommended. Ideal balance of real-time safety and typing fluidity.", recommended: true },
  { id: "10s", label: "10 Seconds", desc: "Comfortable batch interval for steady workflows." },
  { id: "30s", label: "30 Seconds", desc: "Relaxed batching for large schedules." },
  { id: "60s", label: "1 Minute", desc: "Periodic checkpoint saves." },
  { id: "immediate", label: "Immediate", desc: "Persists within half a second of every edit or drag." },
  {
    id: "off",
    label: "Manual Only",
    desc: "No timed saves. Changes are still saved when you click Save Now, switch plans, or close the tab."
  }
];

export const PERSON_COLORS = ["#4FAE93", "#38BDF8", "#F59E0B", "#A78BFA", "#F43F5E", "#10B981", "#FB923C", "#60A5FA"];

/** Links used by context-aware Android early-testing, Web access, and open-source support UI. */
export const APP_DISTRIBUTION_LINKS = {
  WEB_APP_URL: "https://ahmadhassan-bted.github.io/Jantt/",
  ANDROID_TESTER_GROUP_URL: "https://groups.google.com/g/jantt-testers",
  ANDROID_PLAY_TESTING_URL: "https://play.google.com/apps/testing/org.fractal.jantt",
  ANDROID_PLAY_STORE_URL: "https://play.google.com/store/apps/details?id=org.fractal.jantt",
  WHATSAPP_URL: "https://wa.me/923225522383",
  PAYMENT_SUPPORT_URL: "https://ahmadhassan-bted.github.io/Turnitout-Humanizer/support.html",
  GITHUB_ISSUES_URL: "https://github.com/AhmadHassan-BTed/Jantt/issues/new/choose",
  GITHUB_REPO_URL: "https://github.com/AhmadHassan-BTed/Jantt"
} as const;
