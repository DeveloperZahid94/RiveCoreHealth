import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Person } from '@rivecore/contracts';
import { Icon, LoadState, TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { PERSON_LABEL } from './person-label';

@Component({
  selector: 'rc-staff-page',
  imports: [DatePipe, Icon, LoadState, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head">
      <h1 class="rc-page-title">{{ 'staff.people.title' | t }}</h1>
      <a class="rc-btn rc-btn-primary" routerLink="/settings/staff/new"><rc-icon name="plus" />{{ 'staff.people.invite' | t }}</a>
    </div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.people.title' | t">
        <table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.field.name' | t }}</th><th scope="col">{{ 'staff.field.roles' | t }}</th><th scope="col">{{ 'staff.people.seesPatients' | t }}</th>
            <th scope="col">{{ 'staff.field.status' | t }}</th><th scope="col">{{ 'staff.people.lastSignIn' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
          <tbody>
            @for (p of data.value().people; track p.id) {
              <tr>
                <th scope="row">{{ p.fullName }}<br /><span class="rc-muted email">{{ p.email }}</span></th>
                <td>{{ roles(p) }}</td><td>{{ (p.practitioner?.active ? 'staff.yes' : 'staff.no') | t }}</td>
                <td><span class="rc-badge" [class.rc-badge-success]="p.status === 'active'" [class.rc-badge-info]="p.status === 'invited'">{{ label[p.status] | t }}</span></td>
                <td>{{ p.lastSignInAt | date: 'd MMM y, HH:mm' }}</td>
                <td><a class="rc-btn" [routerLink]="['/settings/staff', p.id]" [attr.aria-label]="'staff.openLabel' | t: { name: p.fullName }">{{ 'staff.open' | t }}</a></td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
  styles: `.email { font-weight: 400; }`,
})
export default class StaffPage {
  private readonly api = inject(ClinicApi);
  protected readonly label = PERSON_LABEL;
  protected readonly data = resource({
    loader: async () => {
      const [people, reference] = await Promise.all([this.api.people(), this.api.reference()]);
      return { people, reference };
    },
  });
  protected roles = (p: Person) => (this.data.hasValue() ? this.data.value().reference.roles.filter((r) => p.roles.includes(r.code)).map((r) => r.name).join(', ') : '');
}
