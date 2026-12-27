import { ChangeDetectionStrategy, Component, computed, inject, resource, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PortalPerson, PortalPlan } from '@rivecore/contracts';
import { Alert, Dialog, EmptyState, Icon, LoadState } from '@rivecore/ui';
import { I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PersonForm } from './person-form';
import { PortalApi } from './portal-api';
import { BILL_STATUS, DayPipe, MoneyPipe, RX_STATUS } from './portal-text';
import { PortalStore } from './portal.store';
import { Unlock } from './unlock';

/** Prescriptions, documents, estimates and bills of one person (PP-6 to PP-8). */
@Component({
  selector: 'rc-portal-records-page',
  imports: [Alert, DayPipe, Dialog, EmptyState, Icon, LoadState, MoneyPipe, PersonForm, RouterLink, TranslatePipe, Unlock],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './records.page.html',
  styles: `
    ul { margin: 0; padding: 0; list-style: none; } li { display: flex; align-items: center; justify-content: space-between; gap: var(--rc-space-3); padding-block: var(--rc-space-3); } li + li { border-block-start: 1px solid var(--rc-border); } li > :first-child { min-inline-size: 0; overflow-wrap: anywhere; } li .rc-btn { flex: none; }
    .due { font-size: var(--rc-text-xl); font-weight: 700; } .total { display: flex; justify-content: space-between; font-weight: 700; } .end { text-align: end; } @media (max-width: 600px) { .rc-card { padding: var(--rc-space-4); } }
  `,
})
export default class RecordsPage {
  protected readonly store = inject(PortalStore);
  private readonly api = inject(PortalApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly rxStatus = RX_STATUS;
  protected readonly billStatus = BILL_STATUS;

  protected readonly me = resource({ loader: () => this.api.me() });
  protected readonly people = computed(() => (this.me.hasValue() ? this.me.value().people : []));
  private readonly chosen = signal('');
  protected readonly person = computed((): PortalPerson | undefined => this.people().find((p) => p.patientId === this.chosen()) ?? this.people()[0]);
  private readonly visible = computed(() => (this.person()?.verified && !this.person()?.closed ? this.person()?.patientId : undefined));
  protected readonly records = resource({ params: () => this.visible(), loader: ({ params }) => this.api.records(params) });
  protected readonly bills = resource({ params: () => this.visible(), loader: ({ params }) => this.api.bills(params) });
  protected choose = (id: string) => this.chosen.set(id);

  protected async download(id: string, title: string): Promise<void> {
    const url = URL.createObjectURL(await this.api.file(id));
    const link = document.createElement('a');
    link.href = url;
    link.download = title;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  protected readonly plan = signal<PortalPlan | null>(null);
  private readonly dialog = viewChild<Dialog>('dialog');
  protected ask(plan: PortalPlan): void {
    this.plan.set(plan);
    this.dialog()?.open();
  }
  protected async accept(plan: PortalPlan): Promise<void> {
    await this.api.acceptPlan(plan.id, plan.version);
    this.toasts.success(this.i18n.t('portal.plan.done'));
    this.bills.reload();
  }
}
