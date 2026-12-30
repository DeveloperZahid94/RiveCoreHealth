import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Alert, Icon, LoadState } from '@rivecore/ui';
import { I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PortalApi } from '../portal-api';
import { DayPipe } from '../portal-text';
import { PortalStore } from '../portal.store';
import { type Picked, TimePicker } from './time-picker';

/** Another time for a visit. The old time is given up only when the new one is certain. */
@Component({
  selector: 'rc-move-page',
  imports: [Alert, DayPipe, Icon, LoadState, RouterLink, TimePicker, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="rc-btn rc-btn-quiet" [routerLink]="store.base() + '/visits'"><rc-icon name="back" />{{ 'portal.nav.visits' | t }}</a>
    <h1>{{ 'portal.move.title' | t }}</h1>
    <rc-load-state [of]="visits" />
    @if (visits.hasValue()) {
      @if (visit(); as v) {
        <p><strong>{{ v.service }}</strong>, {{ v.patient }}<br />{{ 'portal.move.now' | t }} {{ v.day | day }}, {{ v.from }}, {{ v.practitioner }}</p>
        @if (notice()) {<rc-alert kind="warning">{{ notice() }}</rc-alert>}
        @if (picked(); as p) {
          <section class="rc-card rc-stack"><p>{{ 'portal.move.to' | t }}<br /><strong>{{ p.day | day }}, {{ p.time }}</strong></p>
            <div class="rc-row"><button type="button" class="rc-btn rc-btn-primary" [disabled]="busy()" [attr.aria-busy]="busy()" (click)="move()">{{ 'portal.move.confirm' | t }}</button>
              <button type="button" class="rc-btn" [disabled]="busy()" (click)="picked.set(null)">{{ 'portal.move.other' | t }}</button></div></section>
        } @else {
          <label class="rc-check"><input type="checkbox" [checked]="!practitionerId()" (change)="practitionerId.set($any($event.target).checked ? '' : v.practitionerId)" />{{ 'portal.move.anyone' | t }}</label>
          <section class="rc-card"><rc-time-picker [branchId]="v.branchId" [serviceId]="v.serviceId" [visitId]="v.id" [practitionerId]="practitionerId()" [version]="asked()" (picked)="picked.set($event)" /></section>
        }
      } @else {<rc-alert kind="info">{{ 'portal.move.cannot' | t }}</rc-alert>}
    }
  `,
  styles: `:host { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: stretch; gap: var(--rc-space-4); } h1 { font-size: var(--rc-text-xl); } a { justify-self: start; } @media (max-width: 600px) { .rc-card { padding: var(--rc-space-3); } }`,
})
export default class MovePage {
  readonly id = input.required<string>();
  protected readonly store = inject(PortalStore);
  private readonly api = inject(PortalApi);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly visits = resource({ loader: () => this.api.visits() });
  protected readonly visit = computed(() => (this.visits.hasValue() ? this.visits.value().find((v) => v.id === this.id() && v.canMove) : undefined));
  protected readonly practitionerId = linkedSignal(() => this.visit()?.practitionerId ?? '');
  protected readonly picked = signal<Picked | null>(null);
  protected readonly notice = signal('');
  protected readonly asked = signal(0);
  protected readonly busy = signal(false);

  protected async move(): Promise<void> {
    const v = this.visit(), to = this.picked();
    if (!v || !to || this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.move(v.id, { ...to, practitionerId: this.practitionerId() || null, version: v.version });
      this.toasts.success(this.i18n.t('portal.move.done'));
      await this.router.navigateByUrl(`${this.store.base()}/visits`);
    } catch (e) {
      this.notice.set((e as Error).message);
      this.picked.set(null);
      this.asked.update((n) => n + 1);
      this.visits.reload();
    } finally {
      this.busy.set(false);
    }
  }
}
