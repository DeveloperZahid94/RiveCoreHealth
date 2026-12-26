import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslatePipe } from '@rivecore/web-core';
import { EmptyState } from './empty-state';

@Component({
  selector: 'rc-not-found-page',
  imports: [EmptyState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<rc-empty-state icon="search" [heading]="'app.notFound.title' | t" [text]="'app.notFound.text' | t" />`,
})
export class NotFoundPage {}
