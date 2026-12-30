import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Section, type SectionGroup } from '@rivecore/ui';
import { ClinicStore } from '../clinic.store';

/** Links between the settings pages; each page brings its own heading. */
@Component({
  selector: 'rc-settings-page',
  imports: [RouterOutlet, Section],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-section label="staff.nav.settings" [groups]="groups()"><router-outlet /></rc-section>
  `,
})
export default class SettingsPage {
  private readonly store = inject(ClinicStore);
  protected readonly groups = computed((): SectionGroup[] => {
    const clinic = this.store.managesClinic(), settings = this.store.can('settings.manage'), staff = this.store.can('staff.manage');
    return [
      { label: 'staff.settings.groupClinic', pages: [
        { label: 'staff.clinic.title', link: '/settings/clinic', show: clinic },
        { label: 'staff.branches.title', link: '/settings/branches', show: settings },
        { label: 'staff.people.title', link: '/settings/staff', show: staff },
        { label: 'staff.schedules.title', link: '/settings/schedules', show: settings },
      ].filter((p) => p.show) },
      { label: 'staff.settings.groupCare', pages: [
        { label: 'staff.services.title', link: '/settings/services', show: clinic },
        { label: 'staff.templates.title', link: '/settings/templates', show: clinic && this.store.has('emr') },
        { label: 'staff.rules.title', link: '/settings/clinical', show: clinic && this.store.has('emr') },
        { label: 'staff.rxDesign.title', link: '/settings/prescriptions', show: clinic && this.store.has('emr') },
        { label: 'staff.teeth.title', link: '/settings/dental', show: clinic && this.store.has('dental') },
      ].filter((p) => p.show) },
      { label: 'staff.settings.groupOnline', pages: [
        { label: 'staff.booking.title', link: '/settings/booking', show: clinic && this.store.has('appointments') },
        { label: 'staff.portal.title', link: '/settings/portal', show: clinic && this.store.has('portal') },
        { label: 'staff.questions.title', link: '/settings/questions', show: clinic && this.store.has('portal') },
        { label: 'staff.website.title', link: '/settings/website', show: clinic && this.store.has('portal') },
        { label: 'staff.poster.title', link: '/settings/poster', show: clinic && this.store.has('portal') },
        { label: 'staff.reviews.title', link: '/settings/reviews', show: clinic && this.store.has('portal') },
      ].filter((p) => p.show) },
      { label: 'staff.settings.groupMoney', pages: [
        { label: 'staff.billing.title', link: '/settings/billing', show: clinic },
        { label: 'staff.stockRules.title', link: '/settings/stock', show: clinic && this.store.has('inventory') },
      ].filter((p) => p.show) },
      { label: 'staff.settings.groupData', pages: [
        { label: 'staff.activity.title', link: '/settings/activity', show: this.store.can('audit.view') },
        { label: 'staff.support.title', link: '/settings/support', show: clinic },
        { label: 'staff.import.title', link: '/settings/import', show: clinic },
        { label: 'staff.copies.title', link: '/settings/copies', show: this.store.isOwner() },
      ].filter((p) => p.show) },
    ];
  });
}
