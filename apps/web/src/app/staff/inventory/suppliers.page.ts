import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { type InventoryOptions, LOCATION_KINDS, type LocationKind } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, listPages, TranslatePipe } from '@rivecore/web-core';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { injectSaved, orNull } from '../forms';
import { StockApi } from '../stock-api';
import { injectPlaces, LOCATION_LABEL } from './stock-text';

type Supplier = InventoryOptions['suppliers'][number];
type Place = InventoryOptions['locations'][number];

/** From whom the clinic buys, and where it keeps things (IN-2, IN-3). */
@Component({
  selector: 'rc-suppliers-page',
  imports: [Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager, ReactiveFormsModule, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <h1 class="rc-page-title">{{ 'staff.supplier.title' | t }}</h1>
    <rc-load-state [of]="places.options" />
    @if (places.options.hasValue()) {
      <section class="rc-card rc-stack" aria-labelledby="s-sup">
        <div class="rc-page-head"><h2 id="s-sup">{{ 'staff.supplier.list' | t }}</h2>@if (manages()) {<button type="button" class="rc-btn" (click)="edit(null)"><rc-icon name="plus" />{{ 'staff.supplier.add' | t }}</button>}</div>
        <div class="rc-table-wrap" tabindex="0" role="region" aria-labelledby="s-sup"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.field.name' | t }}</th><th scope="col">{{ 'staff.supplier.contact' | t }}</th><th scope="col">{{ 'staff.supplier.phone' | t }}</th><th scope="col">{{ 'staff.supplier.email' | t }}</th>@if (manages()) {<th scope="col">{{ 'staff.action' | t }}</th>}</tr></thead>
          <tbody>@for (s of pages.rows(); track s.id) {
            <tr><th scope="row">{{ s.name }}</th><td>{{ s.contact }}</td><td>{{ s.phone }}</td><td>{{ s.email }}</td>@if (manages()) {<td><button type="button" class="rc-btn" [attr.aria-label]="'staff.editLabel' | t: { name: s.name }" (click)="edit(s)">{{ 'staff.edit' | t }}</button></td>}</tr>
          } @empty {<tr><td colspan="5">{{ 'staff.supplier.none' | t }}</td></tr>}</tbody></table></div><rc-pager [of]="pages" /></section>
      <section class="rc-card rc-stack" aria-labelledby="s-pla">
        <div class="rc-page-head"><h2 id="s-pla">{{ 'staff.place.title' | t }}</h2>@if (manages()) {<button type="button" class="rc-btn" (click)="editPlace(null)"><rc-icon name="plus" />{{ 'staff.place.add' | t }}</button>}</div>
        <p class="rc-muted">{{ 'staff.place.text' | t }}</p>
        <div class="rc-table-wrap" tabindex="0" role="region" aria-labelledby="s-pla"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.field.name' | t }}</th><th scope="col">{{ 'staff.field.kind' | t }}</th><th scope="col">{{ 'staff.branch' | t }}</th>@if (manages()) {<th scope="col">{{ 'staff.action' | t }}</th>}</tr></thead>
          <tbody>@for (p of placePages.rows(); track p.id) {
            <tr><th scope="row">{{ p.name }}</th><td>{{ kindLabel[p.kind] | t }}</td><td>{{ p.branch }}</td>@if (manages()) {<td><button type="button" class="rc-btn" [attr.aria-label]="'staff.editLabel' | t: { name: p.name }" (click)="editPlace(p)">{{ 'staff.edit' | t }}</button></td>}</tr>
          }</tbody></table></div><rc-pager [of]="placePages" /></section>
    }
    <rc-dialog #supplierDialog [heading]="supplier()?.name ?? ('staff.supplier.add' | t)">
      <form id="supplier-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="'staff.field.name' | t" [error]="state.error('name')" [required]="true"><input rcInput maxlength="120" formControlName="name" autocomplete="off" /></rc-field>
        <div class="rc-fields">
          <rc-field [label]="'staff.supplier.contact' | t" [error]="state.error('contact')"><input rcInput maxlength="120" formControlName="contact" autocomplete="off" /></rc-field>
          <rc-field [label]="'staff.supplier.phone' | t" [error]="state.error('phone')"><input rcInput type="tel" maxlength="40" formControlName="phone" autocomplete="off" /></rc-field>
        </div>
        <rc-field [label]="'staff.supplier.email' | t" [error]="state.error('email')"><input rcInput type="email" maxlength="254" formControlName="email" autocomplete="off" /></rc-field>
        <rc-field [label]="'staff.supplier.address' | t" [error]="state.error('address')"><textarea rcInput rows="2" maxlength="300" formControlName="address"></textarea></rc-field>
      </form>
      @if (supplier()) {<button rcDialogActions type="button" class="rc-btn rc-btn-danger" [disabled]="state.busy()" (click)="save(true)">{{ 'staff.archive' | t }}</button>}
      <button rcDialogActions type="button" class="rc-btn" (click)="supplierDialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="supplier-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
    <rc-dialog #placeDialog [heading]="place()?.name ?? ('staff.place.add' | t)">
      <form id="place-form" class="rc-stack" [formGroup]="placeForm" (ngSubmit)="savePlace()" novalidate>
        @if (placeState.summary()) {<rc-alert [requestId]="placeState.requestId()">{{ placeState.summary() }}</rc-alert>}
        <rc-field [label]="'staff.field.name' | t" [error]="placeState.error('name')" [required]="true"><input rcInput maxlength="80" formControlName="name" autocomplete="off" /></rc-field>
        <rc-field [label]="'staff.field.kind' | t"><select rcInput formControlName="kind">@for (k of kinds; track k) {<option [value]="k">{{ kindLabel[k] | t }}</option>}</select></rc-field>
        @if (!place() && branches.all().length > 1) {<rc-field [label]="'staff.branch' | t"><select rcInput formControlName="branchId">@for (b of branches.all(); track b.id) {<option [value]="b.id" [selected]="b.id === placeForm.controls.branchId.value">{{ b.name }}</option>}</select></rc-field>}
      </form>
      @if (place()) {<button rcDialogActions type="button" class="rc-btn rc-btn-danger" [disabled]="placeState.busy()" (click)="savePlace(true)">{{ 'staff.archive' | t }}</button>}
      <button rcDialogActions type="button" class="rc-btn" (click)="placeDialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="place-form" class="rc-btn rc-btn-primary" [disabled]="placeState.busy()" [attr.aria-busy]="placeState.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `.rc-page-head { margin: 0; }`,
})
export default class SuppliersPage {
  private readonly api = inject(StockApi);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly notices = injectSaved();
  protected readonly branches = inject(BranchStore);
  protected readonly manages = inject(ClinicStore).movesStock;
  protected readonly places = injectPlaces();
  protected readonly pages = listPages(() => this.places.suppliers());
  protected readonly mine = computed(() => this.places.all().filter((l) => l.mine));
  protected readonly placePages = listPages(() => this.mine());
  protected readonly kinds = LOCATION_KINDS;
  protected readonly kindLabel = LOCATION_LABEL;

  private readonly supplierDialog = viewChild.required<Dialog>('supplierDialog');
  protected readonly supplier = signal<Supplier | null>(null);
  protected readonly form = this.fb.group({ name: ['', Validators.required], contact: [''], phone: [''], email: ['', Validators.email], address: [''] });
  protected readonly state = new FormState(this.form);
  protected edit(s: Supplier | null): void {
    this.supplier.set(s);
    this.form.reset(s ? { name: s.name, contact: s.contact ?? '', phone: s.phone ?? '', email: s.email ?? '', address: s.address ?? '' } : undefined);
    this.state.reset();
    this.supplierDialog().open();
  }
  protected async save(archived = false): Promise<void> {
    const s = this.supplier(), v = this.form.getRawValue(), data = { name: v.name, contact: orNull(v.contact), phone: orNull(v.phone), email: orNull(v.email), address: orNull(v.address) };
    this.done(await this.state.submit(() => this.api.saveSupplier(s?.id ?? null, s ? { ...data, version: s.version, archived } : data)), this.supplierDialog());
  }

  private readonly placeDialog = viewChild.required<Dialog>('placeDialog');
  protected readonly place = signal<Place | null>(null);
  protected readonly placeForm = this.fb.group({ name: ['', Validators.required], kind: ['store' as LocationKind], branchId: [''] });
  protected readonly placeState = new FormState(this.placeForm);
  protected editPlace(p: Place | null): void {
    this.place.set(p);
    this.placeForm.reset({ name: p?.name ?? '', kind: p?.kind ?? 'store', branchId: p?.branchId ?? this.branches.id() ?? '' });
    this.placeState.reset();
    this.placeDialog().open();
  }
  protected async savePlace(archived = false): Promise<void> {
    const p = this.place(), { branchId, ...data } = this.placeForm.getRawValue();
    this.done(await this.placeState.submit(() => this.api.saveLocation(p?.id ?? null, p ? { ...data, version: p.version, archived } : { ...data, branchId })), this.placeDialog());
  }
  private done(result: unknown, dialog: Dialog): void {
    if (result === undefined) return;
    dialog.close();
    this.notices.saved();
    this.places.options.reload();
  }
}
