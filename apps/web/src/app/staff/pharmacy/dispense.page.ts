import { ChangeDetectionStrategy, Component, computed, effect, inject, input, resource, signal } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { Dispense, StockItem } from '@rivecore/contracts';
import { invoiceTotals, pickBatches, toMinor } from '@rivecore/domain';
import { Alert, Combobox, type ComboOption, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BillingApi } from '../billing-api';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { DirectionsPipe, RX_STATUS } from '../clinical/clinical-text';
import { orNull } from '../forms';
import { BatchField } from '../inventory/batch-field';
import { PlaceField } from '../inventory/place-field';
import { lineTotal } from '../inventory/stock-lines';
import { injectPlaces, QUANTITY } from '../inventory/stock-text';
import { MoneyPipe } from '../money';
import { AgePipe, SEX_LABEL } from '../patients/patient-text';
import { StockApi } from '../stock-api';

type RxLine = Dispense['items'][number];
interface Line { rx: RxLine; left: string; options: { item: StockItem; prescribed: boolean }[]; itemId: string; batchId: string; quantity: string; complete: boolean; why: string; allergyWhy: string }

/** One prescription on the counter: what the doctor wrote, what is given for it, from which batch (PH-2 to PH-4). */
@Component({
  selector: 'rc-dispense-page',
  imports: [AgePipe, Alert, BatchField, Combobox, DayPipe, DirectionsPipe, Field, Icon, InputDirective, LoadState, MoneyPipe, PlaceField, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-row"><a class="rc-btn" routerLink="/pharmacy"><rc-icon name="back" />{{ 'staff.pharmacy.queue' | t }}</a></div>
    <rc-load-state [of]="places.options" />
    @if (places.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      @let r = data.value(); @let p = r.patient;
      <section class="rc-card banner" [attr.aria-label]="p.fullName">
        <div><h1>{{ p.fullName }}</h1><p>{{ sex[p.sex] | t }}, {{ p.birthDate | age: p.birthEstimated }} <span class="rc-muted">{{ p.mrn }}</span></p>
          <p class="rc-muted">{{ 'staff.rx.numbered' | t: { n: r.number ?? '' } }}, {{ r.practitioner }}@if (r.day) {, {{ r.day | day }}}</p></div>
        <div class="rc-row">
          @for (a of p.allergies; track a) {<span class="rc-badge rc-badge-clinical"><rc-icon name="alert" />{{ 'staff.patient.allergyTo' | t: { name: a } }}</span>}
          @empty {<span class="rc-badge" [class.rc-badge-warning]="!p.noKnownAllergies">{{ (p.noKnownAllergies ? 'staff.patient.noAllergies' : 'staff.patient.allergiesNotAsked') | t }}</span>}
        </div>
      </section>
      @if (r.note) {<rc-alert kind="info">{{ r.note }}</rc-alert>}
      @for (e of r.earlier; track e.id) {<p><a [routerLink]="['/pharmacy/given', e.id]">{{ 'staff.pharmacy.earlier' | t: { day: (e.day | day), name: e.by } }}</a></p>}
      @if (r.status !== 'issued' && r.status !== 'partly_dispensed') {<rc-alert kind="info">{{ rxStatus[r.status].label | t }}</rc-alert>}
      @else if (store.readOnly()) {<rc-alert kind="warning">{{ 'staff.status.readOnly' | t }}</rc-alert>}
      @else {
        <form class="rc-stack" (submit)="$event.preventDefault(); save()" novalidate>
          @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
          @if (places.here().length > 1) {<div class="rc-fields"><rc-place-field [places]="places" [fixed]="touched()" /></div>}
          @for (l of lines(); track l.rx.id; let n = $index) {
            @let i = chosen(l);
            <section class="rc-card rc-stack" [attr.aria-label]="l.rx.name">
              <div><h2>{{ l.rx.name }}</h2><p>{{ l.rx | directions }}@if (l.rx.instructions) {. {{ l.rx.instructions }}}</p>
                <p class="rc-muted">{{ 'staff.pharmacy.toGive' | t: { n: l.left, all: l.rx.quantity } }}@if (l.rx.overrideReason) {. {{ 'staff.pharmacy.doctorKnows' | t: { reason: l.rx.overrideReason } }}}</p></div>
              <div class="rc-fields">
                <rc-field [label]="'staff.pharmacy.give' | t"><select #s rcInput (change)="pick(n, s.value)">
                  <option value="" [selected]="!l.itemId">{{ 'staff.pharmacy.notNow' | t }}</option>
                  @for (o of l.options; track o.item.id) {<option [value]="o.item.id" [selected]="o.item.id === l.itemId">{{ o.item.name }} ({{ 'staff.stock.available' | t: { n: o.item.quantity } }})</option>}</select></rc-field>
                @if (i) {
                  <rc-batch-field [batches]="i.item.batches" [automatic]="true" [batchId]="l.batchId" (batchIdChange)="change(n, { batchId: $event })" />
                  <rc-field [label]="'staff.stock.quantity' | t" [hint]="i.item.unit" [error]="tried() ? problem(l) : ''"><input #q rcInput inputmode="decimal" autocomplete="off" [value]="l.quantity" (input)="change(n, { quantity: q.value.trim() })" /></rc-field>
                }
              </div>
              @if (i) {
                @if (!i.prescribed) {
                  <rc-alert kind="warning">{{ 'staff.pharmacy.substitute' | t }}</rc-alert>
                  <rc-field [label]="'staff.pharmacy.why' | t" [required]="true" [error]="tried() && !l.why.trim() ? ('error.required' | t) : ''"><input #w rcInput maxlength="300" autocomplete="off" [value]="l.why" (input)="change(n, { why: w.value })" /></rc-field>
                }
                @if (danger(l).length) {
                  <rc-alert>{{ 'staff.pharmacy.allergy' | t: { names: danger(l).join(', ') } }} {{ 'staff.pharmacy.askDoctor' | t }}</rc-alert>
                  <rc-field [label]="'staff.pharmacy.allergyWhy' | t" [required]="true" [error]="tried() && !l.allergyWhy.trim() ? ('error.required' | t) : ''"><input #a rcInput maxlength="300" autocomplete="off" [value]="l.allergyWhy" (input)="change(n, { allergyWhy: a.value })" /></rc-field>
                }
                @if (less(l)) {<label class="rc-check"><input type="checkbox" [checked]="l.complete" (change)="change(n, { complete: $any($event.target).checked })" />{{ 'staff.pharmacy.complete' | t }}</label>}
              }
              <details #other><summary class="rc-btn">{{ 'staff.pharmacy.other' | t }}</summary><rc-combobox [label]="'staff.stock.find' | t" [placeholder]="'staff.stock.findHint' | t" [search]="find" (picked)="substitute(n, $any($event)); other.open = false" /></details>
            </section>
          }
          @if (tried() && !giving().length) {<rc-alert>{{ 'staff.pharmacy.nothingChosen' | t }}</rc-alert>}
          <div class="rc-card end">
            @if (store.has('billing')) {<p>{{ 'staff.pharmacy.total' | t }} <strong>{{ total() | money }}</strong></p>}
            <button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ (store.has('billing') ? 'staff.pharmacy.dispenseBill' : 'staff.pharmacy.dispense') | t }}</button>
          </div>
        </form>
      }
    }
  `,
  styles: `
    p { margin: 0; } h1 { font-size: var(--rc-text-lg); overflow-wrap: anywhere; } h2 { overflow-wrap: anywhere; }
    .banner { position: sticky; inset-block-start: var(--rc-head); z-index: 5; display: flex; flex-wrap: wrap; gap: var(--rc-space-2) var(--rc-space-6); padding: var(--rc-space-4); } .banner > div { flex: 1 1 14rem; min-inline-size: 0; } .banner .rc-badge { white-space: normal; }
    details[open] > summary { margin-block-end: var(--rc-space-3); } summary { list-style: none; } p > a { display: inline-flex; align-items: center; min-block-size: var(--rc-target); }
    .end { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--rc-space-3) var(--rc-space-6); padding: var(--rc-space-4); } .end strong { font-size: var(--rc-text-xl); }
    @media (max-width: 600px) { .banner { position: static; } }
  `,
})
export default class DispensePage {
  readonly id = input.required<string>();
  private readonly api = inject(StockApi);
  private readonly billing = inject(BillingApi);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);
  private readonly key = crypto.randomUUID();
  private readonly branch = inject(BranchStore);
  protected readonly store = inject(ClinicStore);
  protected readonly sex = SEX_LABEL;
  protected readonly rxStatus = RX_STATUS;
  protected readonly places = injectPlaces();
  protected readonly data = resource({ params: () => { const at = this.places.id(); return at ? { id: this.id(), at } : undefined; }, loader: ({ params }) => this.api.toDispense(params.id, params.at) });
  private readonly options = resource({ params: () => this.store.has('billing') || undefined, loader: () => this.billing.options() });
  protected readonly lines = signal<Line[]>([]);
  protected readonly touched = signal(false);
  protected readonly tried = signal(false);
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly giving = computed(() => this.lines().filter((l) => l.itemId));
  protected readonly total = computed(() => invoiceTotals(this.giving().flatMap((l) => {
    const item = this.chosen(l)?.item;
    return item ? lineTotal({ item, batchId: l.batchId, quantity: l.quantity }, this.options.value()?.taxesIncluded ?? false) : [];
  })).total);
  private done = false;

  constructor() {
    protectUnsaved(() => !this.done && this.touched());
    effect(() => {
      if (!this.data.hasValue()) return;
      const r = this.data.value();
      this.lines.set(r.items.flatMap((rx) => {
        const line = r.lines.find((x) => x.id === rx.id);
        if (!line || !toMinor(line.left)) return [];
        const options = line.options.map(({ prescribed, ...item }) => ({ item, prescribed })), first = options.find((o) => o.prescribed && toMinor(o.item.quantity) > 0);
        return [{ rx, left: line.left, options, itemId: first?.item.id ?? '', batchId: '', quantity: first ? this.offer(line.left, first.item) : '', complete: false, why: '', allergyWhy: '' }];
      }));
    });
  }
  /** What is left on the prescription, or what is there. */
  private offer = (left: string, item: StockItem) => (toMinor(item.quantity) < toMinor(left) ? item.quantity : left);
  protected chosen = (l: Line) => l.options.find((o) => o.item.id === l.itemId);
  protected change(n: number, part: Partial<Line>): void {
    this.touched.set(true);
    this.lines.update((all) => all.map((l, i) => (i === n ? { ...l, ...part } : l)));
  }
  protected pick(n: number, itemId: string): void {
    const l = this.lines()[n], item = l.options.find((o) => o.item.id === itemId)?.item;
    this.change(n, { itemId, batchId: '', quantity: item ? this.offer(l.left, item) : '', complete: false });
  }
  protected readonly find = async (text: string): Promise<ComboOption<StockItem>[]> => {
    const at = this.places.id(), patient = this.data.value()?.patient.id ?? null;
    return at ? (await this.api.findItems(at, text, patient)).filter((i) => i.kind === 'medicine').map((value) => ({ label: value.name, detail: this.i18n.t('staff.stock.available', { n: value.quantity }), value })) : [];
  };
  protected substitute(n: number, item: StockItem): void {
    const l = this.lines()[n];
    if (!l.options.some((o) => o.item.id === item.id)) this.change(n, { options: [...l.options, { item, prescribed: false }] });
    this.pick(n, item.id);
  }
  /** Allergies this medicine touches that the doctor has not answered for. */
  protected danger = (l: Line) => (this.chosen(l)?.item.allergies ?? []).filter((a) => !(l.rx.overrideReason && l.rx.allergies.includes(a)));
  protected less = (l: Line) => QUANTITY.test(l.quantity) && toMinor(l.quantity) < toMinor(l.left);
  protected problem(l: Line): string {
    const item = this.chosen(l)?.item;
    if (!item) return '';
    if (!QUANTITY.test(l.quantity)) return this.i18n.t('staff.stock.badQuantity');
    const picked = pickBatches(item.batches, l.batchId || null, l.quantity);
    if (!picked) return this.i18n.t('staff.stock.notEnough');
    return this.store.has('billing') && picked.some((p) => p.batch.price === null) ? this.i18n.t('staff.stock.noPrice') : '';
  }
  protected async save(): Promise<void> {
    this.tried.set(true);
    const give = this.giving(), locationId = this.places.id();
    if (!locationId || !give.length || give.some((l) => this.problem(l) || (!this.chosen(l)?.prescribed && !l.why.trim()) || (this.danger(l).length && !l.allergyWhy.trim()))) return;
    const done = await this.state.submit(() => this.api.dispense(this.key, this.id(), {
      locationId, lines: give.map((l) => ({ prescriptionItemId: l.rx.id, itemId: l.itemId, batchId: l.batchId || null, quantity: l.quantity, complete: l.complete && this.less(l), substitutionReason: orNull(l.why), overrideReason: orNull(l.allergyWhy) })),
    }));
    if (!done) return;
    this.done = true;
    await this.router.navigate(['/pharmacy/given', done.id]);
  }
}
