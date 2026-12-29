import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Tab } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from '../clinic.store';

/** Links between the pages about the team; each page brings its own heading. */
@Component({
  selector: 'rc-team-page',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, Tab, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="rc-tabs" [attr.aria-label]="'staff.nav.team' | t">
      @for (p of pages(); track p.link) {<a [routerLink]="p.link" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ p.label | t }}</a>}
    </nav>
    <router-outlet />
  `,
  styles: `@media print { nav { display: none; } }`,
})
export default class TeamPage {
  private readonly store = inject(ClinicStore);
  protected readonly pages = computed(() => {
    const leads = this.store.leads();
    return [
      { label: 'staff.team.today', link: '/team/today', show: leads }, { label: 'staff.team.month', link: '/team/month', show: leads }, { label: 'staff.team.leaves', link: '/team/leave', show: leads },
      { label: 'staff.team.holidays', link: '/team/holidays', show: leads }, { label: 'staff.pay.title', link: '/team/salaries', show: this.store.paysPeople() }, { label: 'staff.team.people', link: '/team/people', show: leads },
      { label: 'staff.team.rules', link: '/team/rules', show: leads && this.store.managesClinic() },
    ].filter((p) => p.show);
  });
}
