import { ChangeDetectionStrategy, Component } from '@angular/core';
import { EmptyState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';

@Component({
  selector: 'rc-portal-closed-page',
  imports: [EmptyState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main id="main" class="rc-portal">
      <h1 class="rc-page-title">{{ 'portal.title' | t }}</h1>
      <rc-empty-state icon="calendar" [heading]="'portal.closedTitle' | t" [text]="'portal.closedText' | t" />
    </main>
  `,
})
export default class ClosedPage {}
