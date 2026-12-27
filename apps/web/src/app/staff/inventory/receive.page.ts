import { afterNextRender, ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, Injector, input, resource, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { ItemKind, StockItem } from '@rivecore/contracts';
import { fromMinor, toMinor } from '@rivecore/domain';
import { Alert, Combobox, type ComboOption, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { BranchPicker } from '../branch-picker';
import { injectSaved, orNull } from '../forms';
import { AMOUNT, MoneyPipe } from '../money';
import { StockApi } from '../stock-api';
import { PlaceField } from './place-field';
import { injectPlaces, QUANTITY } from './stock-text';

interface Start { itemId: string; name: string; kind: ItemKind; unit: string; packSize: number; current: string | null; orderItemId: string | null; quantity: string; cost: string }

/** What a supplier delivered, line by line as on the delivery note. Made for the keyboard and a scanner (IN-4). */
@Component({
  selector: 'rc-receive-page',
  imports: [Alert, BranchPicker, Combobox, Field, Icon, InputDirective, LoadState, MoneyPipe, PlaceField, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div><a class="rc-btn" [routerLink]="order() ? ['/inventory/orders', order()] : ['/inventory/stock']"><rc-icon name="back" />{{ 'staff.back' | t }}</a></div>
    <div class="rc-page-head"><h1 class="rc-page-title">{{ from.value()?.number ? ('staff.receive.ofOrder' | t: { n: from.value()?.number ?? '' }) : ('staff.receive.title' | t) }}</h1>@if (!order()) {<rc-branch-picker />}</div>
    <rc-load-state [of]="places.options" />
    @if (order()) {<rc-load-state [of]="from" />}
    @if (places.options.hasValue() && (!order() || from.hasValue())) {
      <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="rc-fields">
          @if (!order()) {<rc-field [label]="'staff.supplier.one' | t"><select rcInput formControlName="supplierId"><option value="">{{ 'staff.receive.noSupplier' | t }}</option>@for (s of places.suppliers(); track s.id) {<option [value]="s.id">{{ s.name }}</option>}</select></rc-field>}
          <rc-place-field [places]="places" [label]="'staff.receive.into'" />
          <rc-field [label]="'staff.receive.reference' | t" [error]="state.error('reference')"><input rcInput maxlength="60" formControlName="reference" autocomplete="off" /></rc-field>
          <rc-field [label]="'staff.change.note' | t" [error]="state.error('note')"><input rcInput maxlength="300" formControlName="note" autocomplete="off" /></rc-field>
        </div>
        <rc-combobox [label]="'staff.stock.find' | t" [placeholder]="'staff.stock.findHint' | t" [search]="find" (picked)="add($any($event))" />
        <div formArrayName="lines">
          @for (l of lines.controls; track l; let n = $index) {
            @let c = l.controls;
            <div class="line" [formGroupName]="n" role="group" [attr.aria-label]="c.name.value">
              <div class="what"><strong>{{ c.name.value }}</strong><span class="rc-muted">{{ packs(c.quantity.value, c.packSize.value) || c.unit.value }}</span></div>
              <rc-field class="quantity" [label]="'staff.stock.quantity' | t" [error]="state.error('lines.' + n + '.quantity')"><input rcInput inputmode="decimal" formControlName="quantity" autocomplete="off" (keydown.enter)="next($event)" /></rc-field>
              <rc-field [label]="'staff.receive.cost' | t" [error]="state.error('lines.' + n + '.cost')"><input rcInput inputmode="decimal" formControlName="cost" autocomplete="off" (keydown.enter)="next($event)" /></rc-field>
              <rc-field [label]="'staff.stock.batch' | t" [error]="state.error('lines.' + n + '.number')"><input rcInput maxlength="60" formControlName="number" autocomplete="off" (keydown.enter)="next($event)" /></rc-field>
              <rc-field [label]="'staff.stock.expires' | t" [error]="state.error('lines.' + n + '.expiresOn')"><input rcInput type="date" formControlName="expiresOn" (keydown.enter)="next($event)" /></rc-field>
              <rc-field [label]="'staff.receive.price' | t" [error]="state.error('lines.' + n + '.price')"><input rcInput inputmode="decimal" formControlName="price" [placeholder]="c.current.value ?? ''" autocomplete="off" (keydown.enter)="next($event)" /></rc-field>
              <button type="button" class="rc-btn rc-btn-quiet rc-btn-icon" [attr.aria-label]="'staff.stock.remove' | t: { name: c.name.value }" (click)="lines.removeAt(n); form.markAsDirty()"><rc-icon name="close" /></button>
            </div>
          } @empty {<p class="rc-muted">{{ 'staff.receive.noLines' | t }}</p>}
        </div>
        <p class="rc-muted">{{ 'staff.receive.hint' | t }}</p>
        <p class="sum">{{ 'staff.order.total' | t }} <strong>{{ total() | money }}</strong></p>
        <div><button class="rc-btn rc-btn-primary" [disabled]="state.busy() || !lines.length" [attr.aria-busy]="state.busy()">{{ 'staff.receive.save' | t }}</button></div>
      </form>
    }
  `,
  styles: `
    .rc-page-head { margin: 0; } .sum { text-align: end; } form > p { margin: 0; }
    .line { display: grid; grid-template-columns: minmax(8rem, 2fr) repeat(3, minmax(5.5rem, 1fr)) minmax(10.5rem, 1.2fr) minmax(5.5rem, 1fr) var(--rc-target); align-items: start; gap: var(--rc-space-3); padding-block: var(--rc-space-3); border-block-end: 1px solid var(--rc-border); }
    .what { display: grid; gap: var(--rc-space-1); overflow-wrap: anywhere; } .line > button { margin-block-start: calc(1lh + var(--rc-space-1)); }
    @media (max-width: 1100px) { .line { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } .what { grid-column: 1 / -1; } .line > button { justify-self: end; } }
  `,
})
export default class ReceivePage {
  readonly order = input<string>();
  private readonly api = inject(StockApi);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly notices = injectSaved();
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly key = crypto.randomUUID();
  protected readonly box = viewChild.required(Combobox);
  protected readonly places = injectPlaces();
  protected readonly from = resource({ params: () => this.order(), loader: ({ params }) => this.api.order(params) });
  protected readonly form = this.fb.group({ supplierId: [''], reference: [''], note: [''], lines: this.fb.array([this.line()]) });
  protected readonly lines = this.form.controls.lines;
  protected readonly state = new FormState(this.form);
  private readonly value = toSignal(this.form.valueChanges, { initialValue: null });
  protected readonly total = computed(() => fromMinor((this.value()?.lines ?? []).reduce((all, l) => all + (AMOUNT.test(l.cost ?? '') ? toMinor(l.cost ?? '0') : 0), 0)));

  constructor() {
    this.lines.clear();
    protectUnsaved(() => this.form.dirty);
    // What is still missing of the order.
    effect(() => {
      if (!this.from.hasValue() || this.lines.length) return;
      for (const l of this.from.value().lines) {
        const left = toMinor(l.quantity) - toMinor(l.received);
        if (left <= 0) continue;
        this.lines.push(this.line({ itemId: l.itemId, name: l.name, kind: l.kind, unit: l.unit, packSize: l.packSize, current: l.price, orderItemId: l.id, quantity: fromMinor(left).replace(/\.00$/, ''), cost: toMinor(l.received) ? '' : (l.cost ?? '') }));
      }
    });
  }
  private line(l: Start = { itemId: '', name: '', kind: 'retail', unit: '', packSize: 1, current: null, orderItemId: null, quantity: '', cost: '' }) {
    const known = l.kind === 'medicine' ? [Validators.required] : [];
    return this.fb.group({
      itemId: [l.itemId], name: [l.name], unit: [l.unit], packSize: [l.packSize], current: [l.current], orderItemId: [l.orderItemId],
      quantity: [l.quantity, [Validators.required, Validators.pattern(QUANTITY)]], cost: [l.cost, [Validators.required, Validators.pattern(AMOUNT)]], number: ['', known], expiresOn: ['', known], price: ['', Validators.pattern(AMOUNT)],
    });
  }
  protected readonly find = async (text: string): Promise<ComboOption<StockItem>[]> => {
    const at = this.places.id();
    return at ? (await this.api.findItems(at, text)).map((value) => ({ label: value.name, detail: this.i18n.t('staff.stock.available', { n: value.quantity }), value })) : [];
  };
  /** The same item twice is right: two batches in one delivery. */
  protected add(i: StockItem): void {
    this.lines.push(this.line({ itemId: i.id, name: i.name, kind: i.kind, unit: i.unit, packSize: i.packSize, current: i.price, orderItemId: this.from.value()?.lines.find((l) => l.itemId === i.id)?.id ?? null, quantity: '', cost: '' }));
    this.form.markAsDirty();
    const at = this.lines.length - 1;
    afterNextRender({ read: () => this.host.querySelectorAll<HTMLInputElement>('.quantity input')[at]?.focus() }, { injector: this.injector });
  }
  /** Enter goes to the next field, and after the last one to the search for the next item. */
  protected next(e: Event): void {
    e.preventDefault();
    const fields = [...((e.target as HTMLElement).closest('.line')?.querySelectorAll('input') ?? [])], after = fields[fields.indexOf(e.target as HTMLInputElement) + 1];
    if (after) after.focus();
    else this.box().focus();
  }
  protected packs = (quantity: string, size: number) => (size > 1 && QUANTITY.test(quantity) ? this.i18n.t('staff.receive.packs', { n: String(Math.round((Number(quantity) / size) * 100) / 100), size }) : '');

  protected async save(): Promise<void> {
    const v = this.form.getRawValue(), locationId = this.places.id();
    if (!locationId) return;
    const saved = await this.state.submit(() => this.api.receive(this.key, {
      locationId, supplierId: v.supplierId || null, orderId: this.order() ?? null, reference: orNull(v.reference), note: orNull(v.note),
      lines: v.lines.map(({ itemId, quantity, cost, number, expiresOn, price, orderItemId }) => ({ itemId, quantity, cost, number: orNull(number), expiresOn: expiresOn || null, price: price || null, orderItemId })),
    }));
    if (!saved) return;
    this.notices.saved();
    await this.router.navigate(['/inventory/documents', saved.id]);
  }
}
