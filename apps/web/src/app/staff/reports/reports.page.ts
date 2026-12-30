import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Section, type SectionGroup } from '@rivecore/ui';
import { ClinicStore } from '../clinic.store';

@Component({
  selector: 'rc-reports-page',
  imports: [RouterOutlet, Section],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-section label="staff.nav.reports" [groups]="groups()"><router-outlet /></rc-section>
  `,
})
export default class ReportsPage {
  private readonly store = inject(ClinicStore);
  protected readonly groups = computed((): SectionGroup[] => [
    { label: 'staff.report.groupMoney', pages: [
      { label: 'staff.report.revenue', link: '/reports/revenue', show: this.store.finance() },
      { label: 'staff.report.outstanding', link: '/reports/outstanding', show: this.store.finance() },
      { label: 'staff.report.profit', link: '/reports/profit', show: this.store.finance() },
    ].filter((p) => p.show) },
    { label: 'staff.report.groupPeople', pages: [
      { label: 'staff.report.appointments', link: '/reports/appointments', show: this.store.countsVisits() },
      { label: 'staff.report.patients', link: '/reports/patients', show: this.store.countsPatients() },
      { label: 'staff.report.trends', link: '/reports/trends', show: this.store.compares() },
      { label: 'staff.report.branches', link: '/reports/branches', show: this.store.compares() },
    ].filter((p) => p.show) },
    { label: 'staff.report.groupTeam', pages: [{ label: 'staff.report.attendance', link: '/reports/attendance', show: this.store.leads() }].filter((p) => p.show) },
    { label: 'staff.report.groupStock', pages: [
      { label: 'staff.report.stock', link: '/reports/stock', show: this.store.countsStock() },
      { label: 'staff.report.expiry', link: '/reports/expiry', show: this.store.countsStock() },
      { label: 'staff.report.movement', link: '/reports/movement', show: this.store.countsStock() },
      { label: 'staff.report.purchases', link: '/reports/purchases', show: this.store.countsStock() },
    ].filter((p) => p.show) },
    { label: 'staff.report.groupMedicine', pages: [
      { label: 'staff.report.prescriptions', link: '/reports/prescriptions', show: this.store.countsRx() },
      { label: 'staff.report.pharmacy', link: '/reports/pharmacy', show: this.store.countsStock() && this.store.has('pharmacy') },
      { label: 'staff.report.controlled', link: '/reports/controlled', show: this.store.countsStock() && this.store.has('pharmacy') && this.store.can('rx.view') },
    ].filter((p) => p.show) },
  ]);
}
