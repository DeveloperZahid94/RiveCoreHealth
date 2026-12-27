import { ChangeDetectionStrategy, Component, computed, effect, inject, resource, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import type { PatientLine } from '@rivecore/contracts';
import { fromMinor, invoiceTotals, toMinor } from '@rivecore/domain';
import { Alert, Field, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { BillingApi } from '../billing-api';
import { BranchPicker } from '../branch-picker';
import { ClinicStore } from '../clinic.store';
import { orNull } from '../forms';
import { PlaceField } from '../inventory/place-field';
import { lineTotal, type StockLine, StockLines } from '../inventory/stock-lines';
import { injectPlaces } from '../inventory/stock-text';
import { AMOUNT, MoneyPipe } from '../money';
import { PatientFinder } from '../patients/patient-finder';
import { StockApi } from '../stock-api';

/** Something without a prescription: scan, take the money, done (PH-5 to PH-7). */
@Component({
  selector: 'rc-sale-page',
  imports: [Alert, BranchPicker, Field, InputDirective, LoadState, MoneyPipe, PatientFinder, PlaceField, ReactiveFormsModule, StockLines, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.pharmacy.sale' | t }}</h1><rc-branch-picker /></div>
    <rc-load-state [of]="places.options" />
    @if (places.options.hasValue()) {
      <section class="rc-card rc-stack" [attr.aria-label]="'staff.pharmacy.customer' | t">
        @if (patient(); as p) {<div class="rc-row"><span>{{ 'staff.pharmacy.for' | t }} <strong>{{ p.fullName }}</strong>&ngsp;<span class="rc-muted">{{ p.mrn }}</span></span><button type="button" class="rc-btn" (click)="who(null)">{{ 'staff.pharmacy.noPatient' | t }}</button></div>}
        @else {
          <p>{{ 'staff.pharmacy.anonymous' | t }}</p>
          @if (store.can('patient.view')) {<details><summary class="rc-btn">{{ 'staff.pharmacy.choosePatient' | t }}</summary><rc-patient-finder [pick]="true" (picked)="who($event)" /></details>}
        }
      </section>
      <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        @if (places.here().length > 1) {<div class="rc-fields"><rc-place-field [places]="places" [fixed]="lines().length > 0" /></div>}
        <rc-stock-lines [locationId]="places.id()" [patientId]="patient()?.id ?? null" mode="sale" [taxesIncluded]="options.value()?.taxesIncluded ?? false" [shown]="tried()" [(lines)]="lines" />
        @if (tried() && !lines().length) {<rc-alert>{{ 'staff.change.noLines' | t }}</rc-alert>}
        @if (store.has('billing')) {
          <p class="total" role="status">{{ 'staff.pharmacy.total' | t }} <strong>{{ total() | money }}</strong></p>
          <div class="rc-fields">
            <rc-field [label]="'staff.pharmacy.method' | t"><select rcInput formControlName="methodId">
              @if (patient()) {<option value="later">{{ 'staff.pharmacy.payLater' | t }}</option>}
              @for (m of methods(); track m.id) {<option [value]="m.id">{{ m.name }}</option>}</select></rc-field>
            @if (method()?.kind === 'cash') {
              <rc-field [label]="'staff.pharmacy.received' | t"><input rcInput inputmode="decimal" formControlName="received" autocomplete="off" /></rc-field>
              <p class="change" role="status">{{ 'staff.pharmacy.change' | t }} <strong>{{ change() | money }}</strong></p>
            } @else if (method()) {<rc-field [label]="'staff.pharmacy.reference' | t"><input rcInput maxlength="100" formControlName="reference" autocomplete="off" /></rc-field>}
          </div>
        }
        <div class="end"><button class="rc-btn rc-btn-primary" [disabled]="state.busy() || (store.has('billing') && !options.hasValue())" [attr.aria-busy]="state.busy()">{{ 'staff.pharmacy.sell' | t }}</button></div>
      </form>
    }
  `,
  styles: `
    .rc-page-head, p { margin: 0; } section { padding: var(--rc-space-4) var(--rc-space-6); } details[open] > summary { margin-block-end: var(--rc-space-3); } summary { list-style: none; }
    .total { text-align: end; } .total strong { font-size: var(--rc-text-2xl); } .change { align-self: end; min-block-size: var(--rc-target); } .change strong { font-size: var(--rc-text-lg); } .end { display: flex; justify-content: flex-end; }
  `,
})
export default class SalePage {
  private readonly api = inject(StockApi);
  private readonly billing = inject(BillingApi);
  private readonly router = inject(Router);
  private key = crypto.randomUUID();
  protected readonly store = inject(ClinicStore);
  protected readonly places = injectPlaces();
  protected readonly options = resource({ params: () => this.store.has('billing') || undefined, loader: () => this.billing.options() });
  protected readonly methods = computed(() => this.options.value()?.methods ?? []);
  protected readonly lines = signal<StockLine[]>([]);
  protected readonly patient = signal<PatientLine | null>(null);
  protected readonly tried = signal(false);
  private readonly editor = viewChild(StockLines);
  protected readonly form = inject(NonNullableFormBuilder).group({ methodId: [''], received: [''], reference: [''] });
  protected readonly state = new FormState(this.form);
  private readonly value = toSignal(this.form.valueChanges, { initialValue: this.form.value });
  /** The first one until another is chosen. "Later" is no method. */
  protected readonly method = computed(() => { const id = this.value().methodId; return id === 'later' ? undefined : (this.methods().find((m) => m.id === id) ?? this.methods()[0]); });
  protected readonly total = computed(() => invoiceTotals(this.lines().flatMap((l) => lineTotal(l, this.options.value()?.taxesIncluded ?? false))).total);
  protected readonly change = computed(() => { const { received = '' } = this.value(); return AMOUNT.test(received) ? fromMinor(Math.max(0, toMinor(received) - toMinor(this.total()))) : '0'; });
  private done = false;

  constructor() {
    protectUnsaved(() => !this.done && this.lines().length > 0);
    effect(() => this.firstMethod());
  }
  private firstMethod(): void {
    this.form.controls.methodId.setValue(this.methods()[0]?.id ?? '');
  }
  /** What was scanned for somebody else has not been checked against this person's allergies. */
  protected async who(p: PatientLine | null): Promise<void> {
    this.patient.set(p);
    this.firstMethod();
    const at = this.places.id(), before = this.lines();
    if (!at || !before.length) return;
    const found = await this.state.submit(() => Promise.all(before.map((l) => this.api.findItems(at, l.item.barcode ?? l.item.name, p?.id ?? null))));
    this.lines.set(found ? before.flatMap((l, n) => { const item = found[n].find((i) => i.id === l.item.id); return item ? [{ ...l, item, reason: '' }] : []; }) : []);
  }
  protected async save(): Promise<void> {
    this.tried.set(true);
    const locationId = this.places.id(), method = this.method(), { reference } = this.form.getRawValue();
    if (!locationId || !this.editor()?.ok()) return;
    const done = await this.state.submit(() => this.api.sell(this.key, {
      locationId, patientId: this.patient()?.id ?? null, payment: method && this.store.has('billing') ? { methodId: method.id, reference: method.kind === 'cash' ? null : orNull(reference) } : null,
      lines: this.lines().map((l) => ({ itemId: l.item.id, batchId: l.batchId || null, quantity: l.quantity, overrideReason: orNull(l.reason) })),
    }));
    if (!done) return;
    this.done = true;
    await this.router.navigate(['/pharmacy/given', done.id], { queryParams: { receipt: done.paymentId } });
  }
}
