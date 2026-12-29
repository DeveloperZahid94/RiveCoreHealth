import { afterNextRender, ChangeDetectionStrategy, Component, computed, effect, inject, Injector, resource, signal, viewChild } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { PortalPerson, PortalPlan } from '@rivecore/contracts';
import { Alert, Dialog, EmptyState, Icon, LoadState, Pager } from '@rivecore/ui';
import { I18n, listPages, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PortalFiles } from './files';
import { PersonForm } from './person-form';
import { PortalApi } from './portal-api';
import { BILL_STATUS, DayPipe, MoneyPipe } from './portal-text';
import { PortalStore } from './portal.store';
import { Unlock } from './unlock';

/** Prescriptions, documents, estimates and bills of one person (PP-6 to PP-8). */
@Component({
  selector: 'rc-portal-records-page',
  imports: [Alert, DayPipe, Dialog, EmptyState, Icon, LoadState, MoneyPipe, Pager, PersonForm, PortalFiles, RouterLink, TranslatePipe, Unlock],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './records.page.html',
  styles: `
    .rc-page-title { font-size: clamp(1.75rem, 1.3rem + 1.6vw, 2.5rem); font-weight: 300; letter-spacing: -0.02em; }
    .two { display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr); align-items: start; gap: var(--rc-space-6); } .rc-card { box-shadow: var(--rc-shadow-1); } [hidden] { display: none; } @media (max-width: 860px) { .two { grid-template-columns: minmax(0, 1fr); gap: var(--rc-space-4); } }
    ul { margin: 0; padding: 0; list-style: none; } li { display: flex; align-items: center; justify-content: space-between; gap: var(--rc-space-3); padding-block: var(--rc-space-3); } li + li { border-block-start: 1px solid var(--rc-border); } li > :first-child { min-inline-size: 0; overflow-wrap: anywhere; } li .rc-btn { flex: none; }
    .due { font-size: var(--rc-text-xl); font-weight: 700; } .total { display: flex; justify-content: space-between; font-weight: 700; } .end { text-align: end; } @media (max-width: 600px) { .rc-card { padding: var(--rc-space-4); } }
  `,
})
export default class RecordsPage {
  protected readonly store = inject(PortalStore);
  private readonly api = inject(PortalApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly billStatus = BILL_STATUS;

  protected readonly me = resource({ loader: () => this.api.me() });
  protected readonly people = computed(() => (this.me.hasValue() ? this.me.value().people : []));
  private readonly chosen = signal('');
  protected readonly person = computed((): PortalPerson | undefined => this.people().find((p) => p.patientId === this.chosen()) ?? this.people()[0]);
  private readonly visible = computed(() => (this.person()?.verified && !this.person()?.closed ? this.person()?.patientId : undefined));
  protected readonly records = resource({ params: () => this.visible(), loader: ({ params }) => this.api.records(params) });
  protected readonly bills = resource({ params: () => this.visible(), loader: ({ params }) => this.api.bills(params) });
  protected readonly invoices = listPages(() => (this.bills.hasValue() ? this.bills.value().invoices : []));
  constructor() {
    // "Bills" on "My page" leads here: they load late, so the browser cannot find them itself.
    const wanted = inject(ActivatedRoute).snapshot.fragment === 'bills', injector = inject(Injector);
    const wait = effect(() => {
      if (!wanted) return wait.destroy();
      if (!this.bills.hasValue() || this.records.isLoading()) return;
      wait.destroy();
      afterNextRender(() => document.getElementById('bills')?.scrollIntoView({ block: 'center' }), { injector });
    });
  }
  protected choose = (id: string) => this.chosen.set(id);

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
