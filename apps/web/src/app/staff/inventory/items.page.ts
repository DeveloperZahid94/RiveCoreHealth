import { ChangeDetectionStrategy, Component, computed, inject, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { type Item, ITEM_KINDS, type ItemKind, type Medicine } from '@rivecore/contracts';
import { Alert, Combobox, type ComboOption, Dialog, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, serverPages, TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from '../clinic.store';
import { ClinicalApi } from '../clinical-api';
import { injectSaved, orNull } from '../forms';
import { AMOUNT, MoneyPipe } from '../money';
import { StockApi } from '../stock-api';
import { ITEM_KIND_LABEL } from './stock-text';

/** The clinic's own medicines and materials. Doctors find these first when they prescribe. */
@Component({
  selector: 'rc-items-page',
  imports: [Alert, Combobox, Dialog, Field, Icon, InputDirective, LoadState, MoneyPipe, Pager, ReactiveFormsModule, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.items.title' | t }}</h1>
      @if (manages()) {<button type="button" class="rc-btn rc-btn-primary" (click)="edit(null)"><rc-icon name="plus" />{{ 'staff.items.add' | t }}</button>}</div>
    <p class="rc-muted">{{ 'staff.items.text' | t }}</p>
    <div class="rc-fields"><rc-field [label]="'staff.items.search' | t"><input #search rcInput type="search" maxlength="80" autocomplete="off" (input)="type(search.value)" /></rc-field></div>
    <rc-load-state [of]="list.data" />
    @if (list.data.hasValue()) {
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.items.title' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.field.name' | t }}</th><th scope="col">{{ 'staff.items.generic' | t }}</th><th scope="col">{{ 'staff.field.kind' | t }}</th>@if (clinic.stocks()) {<th scope="col" class="rc-num">{{ 'staff.items.price' | t }}</th>}@if (manages()) {<th scope="col">{{ 'staff.action' | t }}</th>}</tr></thead>
        <tbody>
          @for (i of list.rows(); track i.id) {
            <tr><th scope="row">{{ i.name }} {{ i.strength }} {{ i.form }}@if (i.category) {&ngsp;<span class="rc-muted">{{ i.category }}</span>}</th><td>{{ i.genericName }}</td>
              <td>{{ kindLabel[i.kind] | t }}@if (i.kind === 'medicine' && !i.medicineCode) {&ngsp;<span class="rc-badge rc-badge-warning">{{ 'staff.items.unlinked' | t }}</span>}@if (i.controlled) {&ngsp;<span class="rc-badge">{{ 'staff.items.controlled' | t }}</span>}</td>
              @if (clinic.stocks()) {<td class="rc-num">@if (i.price) {{{ i.price | money }}}</td>}
              @if (manages()) {<td><button type="button" class="rc-btn" [attr.aria-label]="'staff.editLabel' | t: { name: i.name + ' ' + (i.strength ?? '') }" (click)="edit(i)">{{ 'staff.edit' | t }}</button></td>}</tr>
          } @empty {<tr><td colspan="5">{{ (text() ? 'staff.items.notFound' : 'staff.items.none') | t }}</td></tr>}
        </tbody></table></div>
      <rc-pager [of]="list" />
    }
    <rc-dialog #dialog [heading]="editing()?.name ?? ('staff.items.add' | t)">
      <form id="item-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="'staff.field.kind' | t"><select rcInput formControlName="kind">@for (k of kinds; track k) {<option [value]="k">{{ kindLabel[k] | t }}</option>}</select></rc-field>
        @if (form.controls.kind.value === 'medicine') {
          @if (linked(); as name) {<div class="rc-row rc-cell"><span>{{ 'staff.items.linked' | t: { name } }}</span><button type="button" class="rc-btn" (click)="link(null)">{{ 'staff.items.unlink' | t }}</button></div>}
          @else {<rc-combobox [label]="'staff.items.link' | t" [placeholder]="'staff.items.linkHint' | t" [search]="find" (picked)="link($any($event))" />}
        }
        <rc-field [label]="'staff.field.name' | t" [hint]="'staff.items.nameHint' | t" [error]="state.error('name')" [required]="true"><input rcInput maxlength="160" formControlName="name" autocomplete="off" /></rc-field>
        <div class="rc-fields">
          <rc-field [label]="'staff.items.generic' | t" [error]="state.error('genericName')"><input rcInput maxlength="160" formControlName="genericName" autocomplete="off" /></rc-field>
          <rc-field [label]="'staff.items.strength' | t" [error]="state.error('strength')"><input rcInput maxlength="60" formControlName="strength" autocomplete="off" /></rc-field>
          <rc-field [label]="'staff.items.form' | t" [error]="state.error('form')"><input rcInput maxlength="60" formControlName="form" autocomplete="off" /></rc-field>
        </div>
        @if (form.controls.kind.value === 'medicine') {<label class="rc-check"><input type="checkbox" formControlName="prescriptionOnly" />{{ 'staff.items.rxOnly' | t }}</label>
          @if (clinic.stocks()) {<label class="rc-check"><input type="checkbox" formControlName="controlled" />{{ 'staff.items.controlledText' | t }}</label>}}
        @if (clinic.stocks()) {
          <h3>{{ 'staff.items.stock' | t }}</h3>
          <div class="rc-fields">
            <rc-field [label]="'staff.items.unit' | t" [hint]="'staff.items.unitHint' | t" [error]="state.error('unit')" [required]="true"><input rcInput maxlength="20" formControlName="unit" autocomplete="off" /></rc-field>
            <rc-field [label]="'staff.items.pack' | t" [hint]="'staff.items.packHint' | t" [error]="state.error('packSize')" [required]="true"><input rcInput type="number" min="1" max="100000" step="1" formControlName="packSize" /></rc-field>
            <rc-field [label]="'staff.items.price' | t" [hint]="'staff.items.priceHint' | t" [error]="state.error('price')"><input rcInput inputmode="decimal" formControlName="price" autocomplete="off" /></rc-field>
            <rc-field [label]="'staff.items.tax' | t"><select rcInput formControlName="taxRateId"><option value="">{{ 'staff.items.noTax' | t }}</option>@for (x of taxes(); track x.id) {<option [value]="x.id" [selected]="x.id === form.controls.taxRateId.value">{{ x.name }} {{ x.rate }}%</option>}</select></rc-field>
            <rc-field [label]="'staff.items.reorder' | t" [hint]="'staff.items.reorderHint' | t" [error]="state.error('reorderLevel')"><input rcInput inputmode="decimal" formControlName="reorderLevel" autocomplete="off" /></rc-field>
            <rc-field [label]="'staff.items.category' | t"><input rcInput maxlength="60" formControlName="category" autocomplete="off" list="item-categories" /></rc-field>
            <rc-field [label]="'staff.items.barcode' | t" [hint]="'staff.items.barcodeHint' | t" [error]="state.error('barcode')"><input rcInput maxlength="60" formControlName="barcode" autocomplete="off" (keydown.enter)="$event.preventDefault()" /></rc-field>
          </div>
          <datalist id="item-categories">@for (c of categories(); track c) {<option [value]="c"></option>}</datalist>
        }
      </form>
      @if (editing()) {<button rcDialogActions type="button" class="rc-btn rc-btn-danger" [disabled]="state.busy()" (click)="save(true)">{{ 'staff.archive' | t }}</button>}
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="item-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `.rc-page-head { margin: 0; } h3 { font-size: var(--rc-text-md); }`,
})
export default class ItemsPage {
  private readonly medicines = inject(ClinicalApi);
  private readonly api = inject(StockApi);
  protected readonly clinic = inject(ClinicStore);
  private readonly notices = injectSaved();
  private readonly dialog = viewChild.required(Dialog);
  protected readonly kinds = ITEM_KINDS;
  protected readonly kindLabel = ITEM_KIND_LABEL;
  protected readonly manages = computed(() => this.clinic.can('inventory.manage') && !this.clinic.readOnly());
  private readonly options = resource({ params: () => this.clinic.stocks() || undefined, loader: () => this.api.options() });
  protected readonly taxes = computed(() => (this.options.hasValue() ? this.options.value().taxes : []));
  protected readonly categories = computed(() => (this.options.hasValue() ? this.options.value().categories : []));
  protected readonly text = signal('');
  protected readonly list = serverPages({ params: () => ({ text: this.text() }), load: (p, at) => this.api.items(p.text, at.offset) });
  private timer?: ReturnType<typeof setTimeout>;
  protected type(text: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.text.set(text.trim()), 250);
  }
  protected readonly editing = signal<Item | null>(null);
  /** The entry of the platform's list this is; its code makes the allergy check work. */
  protected readonly linked = signal('');
  private code: string | null = null;
  protected readonly form = inject(NonNullableFormBuilder).group({ kind: ['medicine' as ItemKind], name: ['', Validators.required], genericName: [''], strength: [''], form: [''], prescriptionOnly: [true],
    controlled: [false], unit: ['pieces', Validators.required], packSize: [1, [Validators.required, Validators.min(1), Validators.max(100_000)]], price: ['', Validators.pattern(AMOUNT)], taxRateId: [''], reorderLevel: ['', Validators.pattern(/^\d{1,7}(\.\d{1,2})?$/)], category: [''], barcode: [''],
  });
  protected readonly state = new FormState(this.form);
  protected readonly find = async (text: string): Promise<ComboOption<Medicine>[]> => (await this.medicines.findMedicines(text)).filter((m) => !m.own).map((value) => ({ label: value.name, value }));

  protected edit(i: Item | null): void {
    this.editing.set(i);
    this.form.reset(i ? { ...i, genericName: i.genericName ?? '', strength: i.strength ?? '', form: i.form ?? '', price: i.price ?? '', taxRateId: i.taxRateId ?? '', reorderLevel: i.reorderLevel ?? '', category: i.category ?? '', barcode: i.barcode ?? '' } : undefined);
    this.code = i?.medicineCode ?? null;
    this.linked.set(i?.medicineCode ? [i.genericName ?? i.name, i.strength, i.form].filter(Boolean).join(' ') : '');
    this.state.reset();
    this.dialog().open();
  }
  protected link(m: Medicine | null): void {
    this.code = m?.medicineCode ?? null;
    this.linked.set(m?.name ?? '');
    if (!m) return;
    const { name, genericName, strength, form } = this.form.controls, generic = m.genericName ?? '';
    // "Amoxicillin 500 mg capsule": the form is what follows the last unit.
    const rest = m.name.slice(generic.length).trim(), at = /^(.*(?:\d|mg|g|ml|mcg|%|IU|units?|dose))\s+(\D+)$/.exec(rest);
    genericName.setValue(generic);
    strength.setValue(at?.[1] ?? '');
    form.setValue(at?.[2] ?? rest);
    if (!name.value) name.setValue(generic);
  }
  protected async save(archived = false): Promise<void> {
    const i = this.editing(), { genericName, strength, form, price, taxRateId, reorderLevel, category, barcode, ...v } = this.form.getRawValue(), medicine = v.kind === 'medicine';
    const data = { ...v, genericName: orNull(genericName), strength: orNull(strength), form: orNull(form), medicineCode: medicine ? this.code : null, prescriptionOnly: medicine && v.prescriptionOnly, controlled: medicine && v.controlled,
      price: orNull(price), taxRateId: taxRateId || null, reorderLevel: orNull(reorderLevel), category: orNull(category), barcode: orNull(barcode) };
    if (!(await this.state.submit(() => this.api.saveItem(i?.id ?? null, i ? { ...data, version: i.version, archived } : data)))) return;
    this.dialog().close();
    this.notices.saved();
    this.list.data.reload();
  }
}
