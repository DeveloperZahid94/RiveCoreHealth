import { ChangeDetectionStrategy, Component } from '@angular/core';
import { EmptyState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';

@Component({
  selector: 'rc-today-page',
  imports: [EmptyState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'staff.today.title' | t }}</h1>
    <rc-empty-state icon="calendar" [heading]="'staff.today.emptyTitle' | t" [text]="'staff.today.emptyText' | t" />
  `,
})
export default class TodayPage {}
