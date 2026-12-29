import { ChangeDetectionStrategy, Component, inject, resource, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, TableCards } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';

@Component({
  selector: 'rc-branches-page',
  imports: [Alert, Dialog, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head">
      <h1 class="rc-page-title">{{ 'staff.branches.title' | t }}</h1>
      @if (store.managesClinic()) {<button type="button" class="rc-btn rc-btn-primary" (click)="add()"><rc-icon name="plus" />{{ 'staff.branches.add' | t }}</button>}
    </div>
    <rc-load-state [of]="branches" />
    @if (branches.hasValue()) {
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.branches.title' | t">
        <table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.field.name' | t }}</th><th scope="col">{{ 'staff.field.phone' | t }}</th><th scope="col">{{ 'staff.field.address' | t }}</th><th scope="col">{{ 'staff.action' | t }}</th></tr></thead>
          <tbody>
            @for (b of branches.value(); track b.id) {
              <tr><th scope="row">{{ b.name }}</th><td>{{ b.phone }}</td><td>{{ b.address }}</td>
                <td><a class="rc-btn" [routerLink]="['/settings/branches', b.id]" [attr.aria-label]="'staff.openLabel' | t: { name: b.name }">{{ 'staff.open' | t }}</a></td></tr>
            }
          </tbody>
        </table>
      </div>
    }
    <rc-dialog #dialog [heading]="'staff.branches.add' | t">
      <form id="branch-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="'staff.branch.name' | t" [error]="state.error('name')" [required]="true"><input rcInput formControlName="name" autocomplete="off" /></rc-field>
        <rc-field [label]="'staff.branch.timezone' | t" [error]="state.error('timezone')" [required]="true"><select rcInput formControlName="timezone">@for (z of timezones; track z) {<option>{{ z }}</option>}</select></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="branch-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.branches.create' | t }}</button>
    </rc-dialog>
  `,
})
export default class BranchesPage {
  protected readonly store = inject(ClinicStore);
  private readonly api = inject(ClinicApi);
  private readonly router = inject(Router);
  protected readonly timezones = Intl.supportedValuesOf('timeZone');
  protected readonly branches = resource({ loader: () => this.api.branches() });
  private readonly dialog = viewChild.required(Dialog);
  protected readonly form = inject(NonNullableFormBuilder).group({ name: ['', [Validators.required, Validators.minLength(2)]], timezone: ['', Validators.required] });
  protected readonly state = new FormState(this.form);

  protected add(): void {
    const first = this.branches.hasValue() ? this.branches.value()[0]?.timezone : undefined;
    this.form.reset({ name: '', timezone: first ?? Intl.DateTimeFormat().resolvedOptions().timeZone });
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const saved = await this.state.submit(() => this.api.saveBranch(null, { ...this.form.getRawValue(), phone: null, email: null, address: null }));
    if (saved) void this.router.navigate(['/settings/branches', saved.id]);
  }
}
