import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Person } from '@rivecore/contracts';
import { Alert, Icon, LoadState, Pager, TableCards } from '@rivecore/ui';
import { listPages, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { PersonEnd } from './person-end';
import { MODULE_LABEL, PERSON_LABEL } from './person-label';

@Component({
  selector: 'rc-staff-page',
  imports: [Alert, DatePipe, Icon, LoadState, Pager, PersonEnd, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head">
      <h1 class="rc-page-title">{{ 'staff.people.title' | t }}</h1>
      @if (!full()) {<a class="rc-btn rc-btn-primary" routerLink="/settings/staff/new"><rc-icon name="plus" />{{ 'staff.people.add' | t }}</a>}
    </div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @if (data.value().reference.places; as places) {
        <div class="rc-stack places"><p class="rc-muted">{{ 'staff.people.places' | t: { used: places.used, max: places.max } }}</p>
        @if (full()) {<rc-alert kind="warning">{{ 'staff.people.full' | t: { max: places.max } }}</rc-alert>}</div>
      }
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.people.title' | t">
        <table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.field.name' | t }}</th><th scope="col">{{ 'staff.field.roles' | t }}</th><th scope="col">{{ 'staff.people.seesPatients' | t }}</th>
            <th scope="col">{{ 'staff.field.status' | t }}</th><th scope="col">{{ 'staff.people.lastSignIn' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
          <tbody>
            @for (p of pages.rows(); track p.id) {
              <tr>
                <th scope="row">{{ p.fullName }}<br /><span class="rc-muted email">{{ p.email }}</span></th>
                <td>{{ roles(p) }}@for (m of p.modules; track m.code) {<br /><span class="rc-muted">{{ (m.on ? 'staff.module.with' : 'staff.module.without') | t: { module: (moduleLabel[m.code] | t) } }}</span>}</td><td>{{ (p.practitioner?.active ? 'staff.yes' : 'staff.no') | t }}</td>
                <td><span class="rc-badge" [class.rc-badge-success]="p.status === 'active'" [class.rc-badge-info]="p.status === 'invited'">{{ label[p.status] | t }}</span>@if (p.temporaryUntil) {<br /><span class="rc-muted">{{ 'staff.temporary.title' | t }}</span>}</td>
                <td>{{ p.lastSignInAt | date: 'd MMM y' }}</td>
                <td><div class="acts"><a class="rc-btn" [routerLink]="['/settings/staff', p.id]" [attr.aria-label]="'staff.openLabel' | t: { name: p.fullName }">{{ 'staff.open' | t }}</a>
                  @if (p.id !== store.clinic()?.user?.id) {
                    @if (p.status === 'disabled') {<button type="button" class="rc-btn rc-btn-icon" [title]="'staff.person.makeActive' | t" [attr.aria-label]="'staff.person.activeTitle' | t: { name: p.fullName }" (click)="end.open(p, 'active')"><rc-icon name="play" /></button>}
                    @else {<button type="button" class="rc-btn rc-btn-icon" [title]="'staff.person.makeInactive' | t" [attr.aria-label]="'staff.person.inactiveTitle' | t: { name: p.fullName }" (click)="end.open(p, 'inactive')"><rc-icon name="pause" /></button>}
                    <button type="button" class="rc-btn rc-btn-icon" [title]="'staff.person.delete' | t" [attr.aria-label]="'staff.person.deleteTitle' | t: { name: p.fullName }" (click)="end.open(p, 'delete')"><rc-icon name="trash" /></button>
                  }</div></td>
              </tr>
            }
          </tbody>
        </table>
      </div><rc-pager [of]="pages" />
    }
    <rc-person-end #end (done)="data.reload()" />
  `,
  styles: `.email { font-weight: 400; } .acts { display: flex; gap: var(--rc-space-2); } .places { gap: var(--rc-space-3); margin-block-end: var(--rc-space-4); }`,
})
export default class StaffPage {
  private readonly api = inject(ClinicApi);
  protected readonly store = inject(ClinicStore);
  protected readonly label = PERSON_LABEL;
  protected readonly moduleLabel = MODULE_LABEL;
  protected readonly data = resource({
    loader: async () => {
      const [people, reference] = await Promise.all([this.api.people(), this.api.reference()]);
      return { people, reference };
    },
  });
  protected readonly pages = listPages(() => (this.data.hasValue() ? this.data.value().people : []));
  /** The plan has no place left. The server checks it again. */
  protected readonly full = computed(() => {
    const places = this.data.hasValue() ? this.data.value().reference.places : null;
    return !!places && places.used >= places.max;
  });
  protected roles = (p: Person) => (this.data.hasValue() ? this.data.value().reference.roles.filter((r) => p.roles.includes(r.code)).map((r) => r.name).join(', ') : '');
}
