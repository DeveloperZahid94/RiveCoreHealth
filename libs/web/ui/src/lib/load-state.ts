import { ChangeDetectionStrategy, Component, computed, input, type Resource } from '@angular/core';
import { ApiError, TranslatePipe } from '@rivecore/web-core';
import { Alert } from './alert';

/**
 * Loading and error states of a page's data (rule U-6). Show the data itself beside it:
 *   <rc-load-state [of]="clinics" /> @if (clinics.hasValue()) { ... }
 */
@Component({
  selector: 'rc-load-state',
  imports: [Alert, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (failure(); as f) {
      <rc-alert [requestId]="f.requestId">{{ f.message ? f.message : ('error.unexpected' | t) }}
        <button type="button" class="rc-btn" (click)="retry()">{{ 'app.retry' | t }}</button></rc-alert>
    } @else if (!of().hasValue()) {
      <div role="status" [attr.aria-label]="'app.loading' | t">
        @for (width of ['40%', '90%', '75%', '85%']; track width) {<span class="rc-skeleton" [style.inline-size]="width"></span>}
      </div>
    }
  `,
  styles: `
    :host:empty { display: none; }
    div { display: grid; gap: var(--rc-space-4); padding: var(--rc-space-4) 0; }
    button { margin-inline-start: var(--rc-space-3); }
  `,
})
export class LoadState {
  readonly of = input.required<Resource<unknown> & { reload?(): boolean }>();
  protected readonly failure = computed(() => {
    const e = this.of().error();
    // Errors that are not from the API are wrapped by Angular; its cause is ours.
    const known = e instanceof ApiError ? e : e?.cause instanceof ApiError ? e.cause : undefined;
    return e ? { message: known?.message, requestId: known?.requestId } : undefined;
  });
  protected retry = () => void this.of().reload?.();
}
