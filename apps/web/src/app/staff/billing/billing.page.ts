import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslatePipe } from '@rivecore/web-core';
import { Tab } from '@rivecore/ui';
import { ClinicStore } from '../clinic.store';

/** Links between the billing pages; each page brings its own heading. */
@Component({
  selector: 'rc-billing-page',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, Tab, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="rc-tabs" [attr.aria-label]="'staff.nav.billing' | t">
      @for (p of pages(); track p.link) {<a [routerLink]="p.link" rcTab routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: true }">{{ p.label | t }}</a>}
    </nav>
    <router-outlet />
  `,
  styles: `@media print { nav { display: none; } }`,
})
export default class BillingPage {
  private readonly store = inject(ClinicStore);
  protected readonly pages = computed(() => [
    { label: 'staff.bill.work', link: '/billing', show: this.store.bills() },
    { label: 'staff.bill.invoices', link: '/billing/invoices', show: this.store.bills() },
    { label: 'staff.collect.title', link: '/billing/collections', show: this.store.can('billing.collect') || this.store.can('report.finance') },
    { label: 'staff.expense.title', link: '/billing/expenses', show: this.store.can('expense.manage') },
  ].filter((p) => p.show));
}
