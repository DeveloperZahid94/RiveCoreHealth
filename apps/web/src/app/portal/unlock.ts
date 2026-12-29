import { ChangeDetectionStrategy, Component, computed, inject, input, type Resource, signal } from '@angular/core';
import { Icon, LoadState } from '@rivecore/ui';
import { ApiError, PatientAuth, ToastService, TranslatePipe } from '@rivecore/web-core';
import { CodeForm } from './code-form';

/** Medical records ask for a new code when the last one is older than half an hour: phones are lent and lost (docs 5.5). */
@Component({
  selector: 'rc-unlock',
  imports: [CodeForm, Icon, LoadState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[hidden]': '!needed() && of().hasValue()' }, // takes no room when there is nothing to say
  template: `
    @if (needed()) {
      @if (quiet() && !asked() && !later()) {
        <div class="closed"><span aria-hidden="true"><rc-icon name="lock" /></span><p>{{ 'portal.unlock.quiet' | t }}</p><button type="button" class="rc-btn" (click)="asked.set(true)">{{ 'portal.unlock.show' | t }}</button></div>
      } @else {<section class="rc-stack" [class.rc-card]="!quiet()"><h2>{{ 'portal.unlock.title' | t }}</h2><p>{{ 'portal.unlock.text' | t }}</p><rc-code-form [email]="auth.session()?.user?.email ?? ''" (done)="opened()" /></section>}
    } @else {<rc-load-state [of]="of()" />}
  `,
  styles: `.closed { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-4); } .closed p { flex: 1 1 14rem; margin: 0; } .closed span { display: grid; place-items: center; inline-size: 52px; block-size: 52px; border-radius: var(--rc-radius-card); background: var(--rc-brand-soft); color: var(--rc-brand-strong); font-size: 1.4rem; } h2 { font-size: var(--rc-text-lg); }`,
})
export class Unlock {
  readonly of = input.required<Resource<unknown> & { reload(): boolean }>();
  protected readonly auth = inject(PatientAuth);
  private readonly toasts = inject(ToastService);
  /** Among other things on a page: says that something is locked, and asks for the code only when it is wanted. */
  readonly quiet = input(false);
  protected readonly asked = signal(false);
  protected readonly later = signal<(() => Promise<unknown>) | null>(null);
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
    this.asked.set(false);
    if (isLocked(this.of().error())) this.of().reload();
    if (work) void this.run(work);
  }
}
const isLocked = (e: unknown) => e instanceof ApiError && e.code === 'code_needed';
