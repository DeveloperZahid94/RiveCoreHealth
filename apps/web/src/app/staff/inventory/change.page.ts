import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { AdjustReason } from '@rivecore/contracts';
import { Alert, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { injectSaved, orNull } from '../forms';
import { StockApi } from '../stock-api';
import { PlaceField } from './place-field';
import { type StockLine, StockLines } from './stock-lines';
import { injectPlaces } from './stock-text';

type Kind = AdjustReason | 'transfer' | 'supplier';
const KIND_LABEL: Record<Kind, string> = {
  transfer: 'staff.change.transfer', used: 'staff.reason.used', count: 'staff.reason.count', damaged: 'staff.reason.damaged', expired: 'staff.reason.expired', lost: 'staff.reason.lost', supplier: 'staff.stockDoc.supplierReturn',
};

/** Everything that changes stock without a delivery or a sale: first what happened, then what with (IN-6, IN-7, IN-11). */
@Component({
  selector: 'rc-change-stock-page',
  imports: [Alert, BranchPicker, Field, Icon, InputDirective, LoadState, PlaceField, ReactiveFormsModule, RouterLink, StockLines, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div><a class="rc-btn" routerLink="/inventory/stock"><rc-icon name="back" />{{ 'staff.stock.title' | t }}</a></div>
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.change.title' | t }}</h1><rc-branch-picker /></div>
    <rc-load-state [of]="places.options" />
    @if (places.options.hasValue()) {
      <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="rc-fields">
          <rc-field [label]="'staff.change.what' | t"><select #k rcInput (change)="choose($any(k.value))">@for (x of kinds(); track x) {<option [value]="x" [selected]="x === kind()">{{ label[x] | t }}</option>}</select></rc-field>
          <rc-place-field [places]="places" [label]="kind() === 'transfer' ? 'staff.change.from' : 'staff.stock.place'" [fixed]="lines().length > 0" />
          @if (kind() === 'transfer') {
            <rc-field [label]="'staff.change.to' | t" [error]="state.error('to')" [required]="true"><select rcInput formControlName="to"><option value="">{{ 'staff.change.choose' | t }}</option>@for (l of targets(); track l.id) {<option [value]="l.id">{{ l.branchId === branch.id() ? l.name : l.branch + ', ' + l.name }}</option>}</select></rc-field>
          }
          @if (kind() === 'supplier') {
            <rc-field [label]="'staff.supplier.one' | t" [error]="state.error('to')" [required]="true"><select rcInput formControlName="to"><option value="">{{ 'staff.change.choose' | t }}</option>@for (s of places.suppliers(); track s.id) {<option [value]="s.id">{{ s.name }}</option>}</select></rc-field>
          }
          <rc-field [label]="'staff.change.note' | t" [error]="state.error('note')" [required]="kind() === 'supplier'"><input rcInput maxlength="300" formControlName="note" autocomplete="off" /></rc-field>
        </div>
        @if (kind() === 'transfer' && !targets().length) {<rc-alert kind="info">{{ 'staff.change.onePlace' | t }}</rc-alert>}
        @if (kind() === 'count') {<p class="rc-muted">{{ 'staff.change.countText' | t }}</p>}
        <rc-stock-lines [locationId]="places.id()" [mode]="mode()" [shown]="tried()" [(lines)]="lines" />
        @if (tried() && !lines().length) {<rc-alert>{{ 'staff.change.noLines' | t }}</rc-alert>}
        <div><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.change.save' | t }}</button></div>
      </form>
    }
  `,
  styles: `.rc-page-head { margin: 0; }`,
})
export default class ChangeStockPage {
  private readonly api = inject(StockApi);
  private readonly router = inject(Router);
  private readonly store = inject(ClinicStore);
  private readonly notices = injectSaved();
  private readonly key = crypto.randomUUID();
  protected readonly branch = inject(BranchStore);
  protected readonly places = injectPlaces();
  protected readonly label = KIND_LABEL;
  protected readonly kinds = computed((): Kind[] => ['transfer', 'used', ...(this.store.can('inventory.adjust') ? (['count', 'damaged', 'expired', 'lost'] as const) : []), 'supplier']);
  protected readonly kind = signal<Kind>('transfer');
  protected readonly mode = computed(() => (this.kind() === 'transfer' ? 'move' : this.kind() === 'count' ? 'count' : 'batch'));
  protected readonly targets = computed(() => this.places.all().filter((l) => l.id !== this.places.id()));
  protected readonly lines = signal<StockLine[]>([]);
  protected readonly tried = signal(false);
  private readonly editor = viewChild(StockLines);
  protected readonly form = inject(NonNullableFormBuilder).group({ to: ['', Validators.required], note: [''] });
  protected readonly state = new FormState(this.form);
  private done = false;

  constructor() {
    protectUnsaved(() => !this.done && this.lines().length > 0);
  }
  protected choose(kind: Kind): void {
    const { to, note } = this.form.controls;
    this.kind.set(kind);
    this.lines.set([]);
    this.tried.set(false);
    this.state.reset();
    to.reset();
    to.setValidators(kind === 'transfer' || kind === 'supplier' ? Validators.required : null);
    note.setValidators(kind === 'supplier' ? Validators.required : null);
    [to, note].forEach((c) => c.updateValueAndValidity());
  }
  protected async save(): Promise<void> {
    this.tried.set(true);
    const locationId = this.places.id(), kind = this.kind();
    if (!locationId || !this.editor()?.ok()) return void this.form.markAllAsTouched();
    const { to, note: text } = this.form.getRawValue(), note = orNull(text), lines = this.lines().map(({ item, batchId, quantity }) => ({ itemId: item.id, batchId, quantity }));
    const saved = await this.state.submit(() =>
      kind === 'transfer' ? this.api.transfer(this.key, { locationId, toLocationId: to, note, lines: lines.map((l) => ({ ...l, batchId: l.batchId || null })) })
        : kind === 'supplier' ? this.api.sendBack(this.key, { locationId, supplierId: to, reference: null, note: text, lines })
          : this.api.adjust(this.key, { locationId, reason: kind, note, lines }));
    if (!saved) return;
    this.done = true;
    this.notices.saved();
    await this.router.navigate(['/inventory/documents', saved.id]);
  }
}
