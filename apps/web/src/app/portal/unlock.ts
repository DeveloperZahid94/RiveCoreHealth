import { ChangeDetectionStrategy, Component, computed, inject, input, type Resource, signal } from '@angular/core';
import { LoadState } from '@rivecore/ui';
import { ApiError, PatientAuth, ToastService, TranslatePipe } from '@rivecore/web-core';
import { CodeForm } from './code-form';

/** Medical records ask for a new code when the last one is older than half an hour: phones are lent and lost (docs 5.5). */
@Component({
  selector: 'rc-unlock',
  imports: [CodeForm, LoadState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (needed()) {
      <section class="rc-card rc-stack"><h2>{{ 'portal.unlock.title' | t }}</h2><p>{{ 'portal.unlock.text' | t }}</p><rc-code-form [email]="auth.session()?.user?.email ?? ''" (done)="opened()" /></section>
    } @else {<rc-load-state [of]="of()" />}
  `,
})
export class Unlock {
  readonly of = input.required<Resource<unknown> & { reload(): boolean }>();
  protected readonly auth = inject(PatientAuth);
  private readonly toasts = inject(ToastService);
  private readonly later = signal<(() => Promise<unknown>) | null>(null);
  readonly needed = computed(() => !!this.later() || isLocked(this.of().error()));

  /** Does `work` now, or after the code. */
  async run(work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (e) {
      if (isLocked(e)) this.later.set(work);
      else this.toasts.error((e as Error).message);
    }
  }
  protected opened(): void {
    const work = this.later();
    this.later.set(null);
    if (isLocked(this.of().error())) this.of().reload();
    if (work) void this.run(work);
  }
}
const isLocked = (e: unknown) => e instanceof ApiError && e.code === 'code_needed';
