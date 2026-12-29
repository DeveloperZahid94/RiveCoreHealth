import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';

/** The one before, the name of this one, the next one: a month or a year. */
@Component({
  selector: 'rc-step-picker',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'group', '[attr.aria-label]': 'text()' },
  template: `
    <button type="button" class="rc-btn rc-btn-icon" [attr.aria-label]="'staff.team.earlier' | t" (click)="step.emit(-1)"><rc-icon name="chevron" class="left" /></button>
    <strong aria-live="polite">{{ text() }}</strong>
    <button type="button" class="rc-btn rc-btn-icon" [attr.aria-label]="'staff.team.later' | t" (click)="step.emit(1)"><rc-icon name="chevron" class="right" /></button>
  `,
  styles: `:host { display: inline-flex; align-items: center; gap: var(--rc-space-2); } strong { min-inline-size: 9rem; text-align: center; } .left { rotate: 90deg; } .right { rotate: -90deg; }`,
})
export class StepPicker {
  readonly text = input.required<string>();
  readonly step = output<1 | -1>();
}
