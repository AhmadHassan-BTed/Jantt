export type JanttLocale = 'de' | 'en';

export interface NgxJanttLabels {
  // Header & banners
  projectEnd: string;
  tasksCount: string;
  tasksCountOne: string;
  readOnly: string;
  saving: string;
  addTask: string;
  autoReadOnlyPrefix: string;
  dismissError: string;
  readOnlyWriteBlocked: string;
  chartChangeRejected: string;

  // Dialog chrome & actions
  createTaskAria: string;
  editTaskAria: string;
  newTaskTitle: string;
  taskDetailsFallback: string;
  resizeWidthAria: string;
  lockedBadge: string;
  closeDialogAria: string;
  cancel: string;
  close: string;
  save: string;
  titleRequiredError: string;

  // Dialog fields & options
  titleLabel: string;
  startDateLabel: string;
  endDateLabel: string;
  calculatedDuration: string;
  calendarDays: string;
  calendarDaysOne: string;
  statusLabel: string;
  statusNotStarted: string;
  statusInProgress: string;
  statusBlocked: string;
  statusCompleted: string;
  progressLabel: string;
  assigneeLabel: string;
  assigneePlaceholder: string;
  priorityLabel: string;
  priorityDefault: string;
  priorityLow: string;
  priorityMedium: string;
  priorityHigh: string;
  priorityUrgent: string;
  wbsLabel: string;
  wbsPlaceholder: string;
  budgetLabel: string;
  colorLabel: string;
  colorCategoryFallback: string;
  colorReset: string;
  colorAriaPrefix: string;
  predecessorsLabel: string;
  noOtherTasks: string;
  lockedCheckboxLabel: string;
  lockedPermissionNote: string;

  // External update banners
  externalUpdateMessage: string;
  applyExternalUpdate: string;
  externalDeletedMessage: string;
}

export const JANTT_LABELS_DE: NgxJanttLabels = {
  projectEnd: 'Projektende',
  tasksCount: 'Aufgaben',
  tasksCountOne: 'Aufgabe',
  readOnly: 'Nur Lesen',
  saving: 'Speichert…',
  addTask: '+ Neue Aufgabe',
  autoReadOnlyPrefix: 'Automatischer Lesemodus:',
  dismissError: 'Fehlermeldung schließen',
  readOnlyWriteBlocked: 'Änderungen sind im Lesemodus oder während des Speicherns gesperrt.',
  chartChangeRejected: 'Änderung am Diagramm abgelehnt.',

  createTaskAria: 'Neue Aufgabe anlegen',
  editTaskAria: 'Aufgabe bearbeiten',
  newTaskTitle: 'Neue Aufgabe',
  taskDetailsFallback: 'Aufgabendetails',
  resizeWidthAria: 'Breite anpassen',
  lockedBadge: 'Gesperrt',
  closeDialogAria: 'Dialog schließen',
  cancel: 'Abbrechen',
  close: 'Schließen',
  save: 'Speichern',
  titleRequiredError: 'Bitte einen Titel für die Aufgabe angeben.',

  titleLabel: 'Aufgabentitel',
  startDateLabel: 'Startdatum',
  endDateLabel: 'Enddatum',
  calculatedDuration: 'Berechnete Dauer:',
  calendarDays: 'Kalendertage',
  calendarDaysOne: 'Kalendertag',
  statusLabel: 'Status',
  statusNotStarted: 'Nicht gestartet',
  statusInProgress: 'In Arbeit',
  statusBlocked: 'Blockiert',
  statusCompleted: 'Abgeschlossen',
  progressLabel: 'Fortschritt',
  assigneeLabel: 'Verantwortlich',
  assigneePlaceholder: 'Team oder Person',
  priorityLabel: 'Priorität',
  priorityDefault: 'Standard',
  priorityLow: 'Niedrig',
  priorityMedium: 'Mittel',
  priorityHigh: 'Hoch',
  priorityUrgent: 'Dringend',
  wbsLabel: 'WBS-Code',
  wbsPlaceholder: 'z. B. 1.2',
  budgetLabel: 'Planbudget (€)',
  colorLabel: 'Balkenfarbe',
  colorCategoryFallback: 'Kategoriefarbe',
  colorReset: 'Zurücksetzen',
  colorAriaPrefix: 'Farbe',
  predecessorsLabel: 'Vorgänger (Ende-Anfang',
  noOtherTasks: 'Keine weiteren Aufgaben vorhanden.',
  lockedCheckboxLabel: 'Termin gesperrt (darf nicht automatisch verschoben werden)',
  lockedPermissionNote: '– nur mit Sperrberechtigung änderbar',

  externalUpdateMessage:
    'Dieser Task wurde extern aktualisiert. Unberührte Felder wurden übernommen; beim Speichern bleiben deine Änderungen erhalten.',
  applyExternalUpdate: 'Externen Stand übernehmen',
  externalDeletedMessage:
    'Diese Aufgabe wurde extern entfernt. Speichern ist nicht mehr möglich.'
};

export const JANTT_LABELS_EN: NgxJanttLabels = {
  projectEnd: 'Project end',
  tasksCount: 'tasks',
  tasksCountOne: 'task',
  readOnly: 'Read only',
  saving: 'Saving…',
  addTask: '+ New task',
  autoReadOnlyPrefix: 'Automatic read-only mode:',
  dismissError: 'Dismiss error message',
  readOnlyWriteBlocked: 'Changes are blocked in read-only mode or while saving.',
  chartChangeRejected: 'Chart change rejected.',

  createTaskAria: 'Create new task',
  editTaskAria: 'Edit task',
  newTaskTitle: 'New task',
  taskDetailsFallback: 'Task details',
  resizeWidthAria: 'Resize width',
  lockedBadge: 'Locked',
  closeDialogAria: 'Close dialog',
  cancel: 'Cancel',
  close: 'Close',
  save: 'Save',
  titleRequiredError: 'Please enter a title for the task.',

  titleLabel: 'Task title',
  startDateLabel: 'Start date',
  endDateLabel: 'End date',
  calculatedDuration: 'Calculated duration:',
  calendarDays: 'calendar days',
  calendarDaysOne: 'calendar day',
  statusLabel: 'Status',
  statusNotStarted: 'Not started',
  statusInProgress: 'In progress',
  statusBlocked: 'Blocked',
  statusCompleted: 'Completed',
  progressLabel: 'Progress',
  assigneeLabel: 'Assignee',
  assigneePlaceholder: 'Team or person',
  priorityLabel: 'Priority',
  priorityDefault: 'Default',
  priorityLow: 'Low',
  priorityMedium: 'Medium',
  priorityHigh: 'High',
  priorityUrgent: 'Urgent',
  wbsLabel: 'WBS code',
  wbsPlaceholder: 'e.g. 1.2',
  budgetLabel: 'Planned budget (€)',
  colorLabel: 'Bar color',
  colorCategoryFallback: 'Category color',
  colorReset: 'Reset',
  colorAriaPrefix: 'Color',
  predecessorsLabel: 'Predecessors (Finish-to-Start',
  noOtherTasks: 'No other tasks available.',
  lockedCheckboxLabel: 'Schedule locked (cannot be shifted automatically)',
  lockedPermissionNote: '– requires lock permission to change',

  externalUpdateMessage:
    'This task was updated externally. Untouched fields are synced; saving merges your edits with the latest version.',
  applyExternalUpdate: 'Load external version',
  externalDeletedMessage:
    'This task was deleted externally. Saving is no longer possible.'
};

export function resolveJanttLabels(
  locale: JanttLocale = 'en',
  overrides?: Partial<NgxJanttLabels>
): NgxJanttLabels {
  const base = locale === 'de' ? JANTT_LABELS_DE : JANTT_LABELS_EN;
  if (!overrides) return base;
  return { ...base, ...overrides };
}
