import { afterNextRender, ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, Injector, input, resource, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { StockItem } from '@rivecore/contracts';
import { fromMinor, toMinor } from '@rivecore/domain';
import { Alert, Combobox, type ComboOption, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { injectSaved, orNull } from '../forms';
import { AMOUNT, MoneyPipe } from '../money';
import { StockApi } from '../stock-api';
import { injectPlaces, QUANTITY } from './stock-text';

/** A new order, or a draft of one. */
@Component({
  selector: 'rc-order-form-page',
  imports: [Alert, BranchPicker, Combobox, Field, Icon, InputDirective, LoadState, MoneyPipe, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div><a class="rc-btn" [routerLink]="id() ? ['/inventory/orders', id()] : ['/inventory/orders']"><rc-icon name="back" />{{ 'staff.back' | t }}</a></div>
    <div class="rc-page-head"><h1 class="rc-page-title">{{ (id() ? 'staff.order.edit' : 'staff.order.new') | t }}</h1>@if (!id()) {<rc-branch-picker />}</div>
    <rc-load-state [of]="places.options" />
    @if (id()) {<rc-load-state [of]="order" />}
    @if (places.options.hasValue() && (!id() || order.hasValue())) {
      @if (!places.suppliers().length) {<rc-alert kind="info">{{ 'staff.order.noSupplier' | t }} <a routerLink="/inventory/suppliers">{{ 'staff.supplier.add' | t }}</a></rc-alert>}
      <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="rc-fields">
          <rc-field [label]="'staff.supplier.one' | t" [error]="state.error('supplierId')" [required]="true"><select rcInput formControlName="supplierId"><option value="">{{ 'staff.change.choose' | t }}</option>@for (s of places.suppliers(); track s.id) {<option [value]="s.id" [selected]="s.id === form.controls.supplierId.value">{{ s.name }}</option>}</select></rc-field>
          <rc-field [label]="'staff.order.expected' | t" [error]="state.error('expectedOn')"><input rcInput type="date" formControlName="expectedOn" /></rc-field>
          <rc-field [label]="'staff.change.note' | t" [error]="state.error('note')"><input rcInput maxlength="300" formControlName="note" autocomplete="off" /></rc-field>
        </div>
        <rc-combobox [label]="'staff.stock.find' | t" [placeholder]="'staff.stock.findHint' | t" [search]="find" (picked)="add($any($event))" />
        <div formArrayName="lines">
          @for (l of lines.controls; track l; let n = $index) {
            @let c = l.controls;
            <div class="line" [formGroupName]="n" role="group" [attr.aria-label]="c.name.value">
              <div class="what"><strong>{{ c.name.value }}</strong><span class="rc-muted">{{ packs(c.quantity.value, c.packSize.value) || c.stock.value }}</span></div>
              <rc-field class="quantity" [label]="'staff.stock.quantity' | t" [hint]="c.unit.value" [error]="state.error('lines.' + n + '.quantity')"><input rcInput inputmode="decimal" formControlName="quantity" autocomplete="off" (keydown.enter)="$event.preventDefault(); box().focus()" /></rc-field>
              <rc-field [label]="'staff.receive.cost' | t" [hint]="'staff.receive.costHint' | t" [error]="state.error('lines.' + n + '.cost')"><input rcInput inputmode="decimal" formControlName="cost" autocomplete="off" (keydown.enter)="$event.preventDefault(); box().focus()" /></rc-field>
              <button type="button" class="rc-btn rc-btn-quiet rc-btn-icon" [attr.aria-label]="'staff.stock.remove' | t: { name: c.name.value }" (click)="lines.removeAt(n); form.markAsDirty()"><rc-icon name="close" /></button>
            </div>
          } @empty {<p class="rc-muted">{{ 'staff.order.noLines' | t }}</p>}
        </div>
        <p class="sum">{{ 'staff.order.total' | t }} <strong>{{ total() | money }}</strong></p>
        <div><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.order.saveDraft' | t }}</button></div>
      </form>
    }
  `,
  styles: `
    .rc-page-head { margin: 0; } .sum { text-align: end; }
    .line { display: grid; grid-template-columns: minmax(10rem, 3fr) minmax(7rem, 1fr) minmax(8rem, 1fr) var(--rc-target); align-items: start; gap: var(--rc-space-3); padding-block: var(--rc-space-3); border-block-end: 1px solid var(--rc-border); }
    .what { display: grid; gap: var(--rc-space-1); overflow-wrap: anywhere; } .line > button { margin-block-start: calc(1lh + var(--rc-space-1)); }
    @media (max-width: 700px) { .line { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) var(--rc-target); } .what { grid-column: 1 / -1; } }
  `,
})
export default class OrderFormPage {
  readonly id = input<string>();
  private readonly api = inject(StockApi);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly branch = inject(BranchStore);
  private readonly notices = injectSaved();
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly key = crypto.randomUUID();
  protected readonly box = viewChild.required(Combobox);
  protected readonly places = injectPlaces();
  protected readonly order = resource({ params: () => this.id(), loader: ({ params }) => this.api.order(params) });
  protected readonly form = this.fb.group({ supplierId: ['', Validators.required], expectedOn: [''], note: [''], lines: this.fb.array([this.line()]) });
  protected readonly lines = this.form.controls.lines;
  protected readonly state = new FormState(this.form);
  private readonly value = toSignal(this.form.valueChanges, { initialValue: null });
  protected readonly total = computed(() => fromMinor((this.value()?.lines ?? []).reduce((all, l) => all + (AMOUNT.test(l.cost ?? '') ? toMinor(l.cost ?? '0') : 0), 0)));

  constructor() {
    this.lines.clear();
    protectUnsaved(() => this.form.dirty);
    effect(() => {
      if (!this.id() || !this.order.hasValue() || this.form.dirty) return;
      const o = this.order.value();
      this.lines.clear();
      for (const l of o.lines) this.lines.push(this.line({ itemId: l.itemId, name: l.name, unit: l.unit, packSize: l.packSize, quantity: l.quantity, cost: l.cost ?? '', stock: '' }));
      this.form.patchValue({ supplierId: o.supplierId, expectedOn: o.expectedOn ?? '', note: o.note ?? '' });
      this.form.markAsPristine();
    });
  }
  private line(l = { itemId: '', name: '', unit: '', packSize: 1, quantity: '', cost: '', stock: '' }) {
    return this.fb.group({ itemId: [l.itemId], name: [l.name], unit: [l.unit], packSize: [l.packSize], stock: [l.stock], quantity: [l.quantity, [Validators.required, Validators.pattern(QUANTITY)]], cost: [l.cost, Validators.pattern(AMOUNT)] });
  }
  protected readonly find = async (text: string): Promise<ComboOption<StockItem>[]> => {
    const at = this.places.id();
    return at ? (await this.api.findItems(at, text)).map((value) => ({ label: value.name, detail: this.i18n.t('staff.stock.available', { n: value.quantity }), value })) : [];
  };
  protected add(i: StockItem): void {
    let at = this.lines.controls.findIndex((l) => l.controls.itemId.value === i.id);
    if (at < 0) {
      at = this.lines.length;
      this.lines.push(this.line({ itemId: i.id, name: i.name, unit: i.unit, packSize: i.packSize, quantity: '', cost: '', stock: this.i18n.t('staff.stock.available', { n: i.quantity }) }));
      this.form.markAsDirty();
    }
    afterNextRender({ read: () => this.host.querySelectorAll<HTMLInputElement>('.quantity input')[at]?.focus() }, { injector: this.injector });
  }
  /** "3 packs of 10" */
  protected packs = (quantity: string, size: number) => (size > 1 && QUANTITY.test(quantity) ? this.i18n.t('staff.receive.packs', { n: String(Math.round((Number(quantity) / size) * 100) / 100), size }) : '');

  protected async save(): Promise<void> {
    const v = this.form.getRawValue(), id = this.id(), branchId = this.branch.id();
    const data = { supplierId: v.supplierId, expectedOn: v.expectedOn || null, note: orNull(v.note), lines: v.lines.map(({ itemId, quantity, cost }) => ({ itemId, quantity, cost: cost || null })) };
    const saved = await this.state.submit(() => (id ? this.api.changeOrder(id, { ...data, version: this.order.value()?.version ?? 0 }) : this.api.addOrder(this.key, { ...data, branchId: branchId ?? '' })));
    if (!saved) return;
    this.notices.saved();
    await this.router.navigate(['/inventory/orders', saved.id]);
  }
}
