import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslatePipe } from '@rivecore/web-core';
import { Tab } from '@rivecore/ui';
import { ClinicStore } from '../clinic.store';

@Component({
  selector: 'rc-reports-page',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, Tab, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="rc-tabs" [attr.aria-label]="'staff.nav.reports' | t">
      @for (p of pages(); track p.link) {<a [routerLink]="p.link" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ p.label | t }}</a>}
    </nav>
    <router-outlet />
  `,
  styles: `@media print { nav { display: none; } }`,
})
export default class ReportsPage {
  private readonly store = inject(ClinicStore);
  protected readonly pages = computed(() => [
    { label: 'staff.report.revenue', link: '/reports/revenue', show: this.store.finance() },
    { label: 'staff.report.outstanding', link: '/reports/outstanding', show: this.store.finance() },
    { label: 'staff.report.profit', link: '/reports/profit', show: this.store.finance() },
    { label: 'staff.report.appointments', link: '/reports/appointments', show: this.store.countsVisits() },
    { label: 'staff.report.patients', link: '/reports/patients', show: this.store.countsPatients() },
    { label: 'staff.report.trends', link: '/reports/trends', show: this.store.compares() },
    { label: 'staff.report.branches', link: '/reports/branches', show: this.store.compares() },
    { label: 'staff.report.prescriptions', link: '/reports/prescriptions', show: this.store.countsRx() },
    { label: 'staff.report.stock', link: '/reports/stock', show: this.store.stocks() },
    { label: 'staff.report.expiry', link: '/reports/expiry', show: this.store.stocks() },
    { label: 'staff.report.movement', link: '/reports/movement', show: this.store.stocks() },
    { label: 'staff.report.purchases', link: '/reports/purchases', show: this.store.stocks() },
    { label: 'staff.report.pharmacy', link: '/reports/pharmacy', show: this.store.stocks() && this.store.has('pharmacy') },
    { label: 'staff.report.controlled', link: '/reports/controlled', show: this.store.stocks() && this.store.has('pharmacy') && this.store.can('rx.view') },
  ].filter((p) => p.show));
}
