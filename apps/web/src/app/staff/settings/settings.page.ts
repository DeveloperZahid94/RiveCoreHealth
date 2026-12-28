import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslatePipe } from '@rivecore/web-core';
import { Tab } from '@rivecore/ui';
import { ClinicStore } from '../clinic.store';

/** Links between the settings pages; each page brings its own heading. */
@Component({
  selector: 'rc-settings-page',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, Tab, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="rc-tabs" [attr.aria-label]="'staff.nav.settings' | t">
      @for (p of pages(); track p.link) {<a [routerLink]="p.link" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ p.label | t }}</a>}
    </nav>
    <router-outlet />
  `,
})
export default class SettingsPage {
  private readonly store = inject(ClinicStore);
  protected readonly pages = computed(() => {
    const clinic = this.store.managesClinic(), settings = this.store.can('settings.manage'), staff = this.store.can('staff.manage');
    return [
      { label: 'staff.clinic.title', link: '/settings/clinic', show: clinic },
      { label: 'staff.branches.title', link: '/settings/branches', show: settings },
      { label: 'staff.people.title', link: '/settings/staff', show: staff },
      { label: 'staff.schedules.title', link: '/settings/schedules', show: settings },
      { label: 'staff.services.title', link: '/settings/services', show: clinic },
      { label: 'staff.templates.title', link: '/settings/templates', show: clinic && this.store.has('emr') },
      { label: 'staff.rules.title', link: '/settings/clinical', show: clinic && this.store.has('emr') },
      { label: 'staff.teeth.title', link: '/settings/dental', show: clinic && this.store.has('dental') },
      { label: 'staff.booking.title', link: '/settings/booking', show: clinic && this.store.has('appointments') },
      { label: 'staff.portal.title', link: '/settings/portal', show: clinic && this.store.has('portal') },
      { label: 'staff.website.title', link: '/settings/website', show: clinic && this.store.has('portal') },
      { label: 'staff.stockRules.title', link: '/settings/stock', show: clinic && this.store.has('inventory') },
      { label: 'staff.billing.title', link: '/settings/billing', show: clinic },
      { label: 'staff.activity.title', link: '/settings/activity', show: this.store.can('audit.view') },
      { label: 'staff.support.title', link: '/settings/support', show: clinic },
      { label: 'staff.import.title', link: '/settings/import', show: clinic },
      { label: 'staff.copies.title', link: '/settings/copies', show: this.store.isOwner() },
    ].filter((p) => p.show);
  });
}
