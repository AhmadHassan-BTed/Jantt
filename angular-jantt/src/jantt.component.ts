import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import {
  NgxJanttComponent,
  type JanttFailureEvent,
  type PlanRule,
  type ProjectPlan,
  type ProjectTask
} from 'ngx-jantt';

/**
 * Local compatibility bridge for legacy callers referencing `<app-jantt>` with `(proposed)`.
 */
@Component({
  selector: 'app-jantt',
  standalone: true,
  imports: [NgxJanttComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ngx-jantt
      [plan]="plan()"
      [readOnly]="readOnly()"
      [saving]="saving()"
      [useBuiltInDialog]="useBuiltInDialog()"
      [canEditLocks]="canEditLocks()"
      [rule]="rule()"
      (planChange)="proposed.emit($event)"
      (taskSelected)="taskSelected.emit($event)"
      (failed)="failed.emit($event)"
    />
  `
})
export class JanttLegacyBridgeComponent {
  readonly plan = input.required<ProjectPlan>();
  readonly readOnly = input<boolean>(false);
  readonly saving = input<boolean>(false);
  readonly useBuiltInDialog = input<boolean>(true);
  readonly canEditLocks = input<boolean>(false);
  readonly rule = input<PlanRule | undefined>(undefined);

  readonly proposed = output<ProjectPlan>();
  readonly taskSelected = output<ProjectTask>();
  readonly failed = output<JanttFailureEvent>();
}
