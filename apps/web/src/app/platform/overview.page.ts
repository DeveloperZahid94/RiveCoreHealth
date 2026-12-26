import { ChangeDetectionStrategy, Component } from '@angular/core';
import { EmptyState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';

@Component({
  selector: 'rc-overview-page',
  imports: [EmptyState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'platform.overview.title' | t }}</h1>
    <rc-empty-state icon="building" [heading]="'platform.overview.emptyTitle' | t" [text]="'platform.overview.emptyText' | t" />
  `,
})
export default class OverviewPage {}
