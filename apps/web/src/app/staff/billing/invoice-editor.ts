import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, resource, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import type { BillingOptions, Invoice } from '@rivecore/contracts';
import { invoiceTotals, lineAmounts } from '@rivecore/domain';
import { Alert, Combobox, type ComboOption, Dialog, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { map } from 'rxjs';
import { BillingApi } from '../billing-api';
import { injectSaved, orNull } from '../forms';
import { AMOUNT, MoneyPipe } from '../money';

type Service = BillingOptions['services'][number];

/** A draft: its lines, with totals while typing, and issuing it. The server calculates the real totals (F-2). */
@Component({
  selector: 'rc-invoice-editor',
  imports: [Alert, Combobox, Dialog, Field, Icon, InputDirective, LoadState, MoneyPipe, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './invoice-editor.html',
  styles: `
    :host { display: block; }
    .lines { display: grid; }
    .line { display: grid; grid-template-columns: minmax(10rem, 3fr) minmax(4rem, 1fr) minmax(6rem, 1.5fr) minmax(6rem, 1.5fr) minmax(7rem, 2fr) minmax(6rem, auto) var(--rc-target); align-items: start; gap: var(--rc-space-3); padding-block: var(--rc-space-3); border-block-end: 1px solid var(--rc-border); }
    .fixed { display: grid; gap: var(--rc-space-1); overflow-wrap: anywhere; }
    .fixed > span:last-child { display: flex; align-items: center; min-block-size: var(--rc-target); }
    .fixed > span:first-child { font-weight: 600; } .amount { justify-self: end; text-align: end; font-variant-numeric: tabular-nums; } .amount > span:last-child { justify-content: flex-end; }
    .line > button { margin-block-start: calc(1lh + var(--rc-space-1)); }
    .sum { display: grid; grid-template-columns: auto auto; justify-content: end; gap: var(--rc-space-2) var(--rc-space-6); margin: 0; font-variant-numeric: tabular-nums; }
    .sum dd { margin: 0; text-align: end; } .total { font-size: var(--rc-text-lg); font-weight: 600; }
    .end { justify-content: flex-end; }
    @media (max-width: 1100px) { .line { grid-template-columns: repeat(6, minmax(0, 1fr)); } .name { grid-column: span 6; } .third { grid-column: span 2; } .half { grid-column: span 3; } .amount { grid-column: span 2; } .line > button { grid-column: span 1; justify-self: end; } }
  `,
})
export class InvoiceEditor {
  readonly invoice = input.required<Invoice>();
  readonly changed = output();
  private readonly api = inject(BillingApi);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);
  private readonly notices = injectSaved();
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly issueDialog = viewChild.required<Dialog>('issueDialog');
  private readonly discardDialog = viewChild.required<Dialog>('discardDialog');
  protected readonly options = resource({ loader: () => this.api.options() });
  protected readonly choices = computed(() => (this.options.hasValue() ? this.options.value() : null));
  /** Of the draft that is in the form. Not of a newer one, or somebody's change would be overwritten. */
  private version = 0;
  private loaded = '';

  protected readonly form = this.fb.group({ items: this.fb.array([this.line()]), practitionerId: [''], discountReason: [''], note: [''] });
  protected readonly items = this.form.controls.items;
  protected readonly state = new FormState(this.form);
  protected readonly action = new FormState(this.fb.group({}));
  private readonly value = toSignal(this.form.valueChanges.pipe(map(() => this.form.getRawValue())), { initialValue: this.form.getRawValue() });
  protected readonly amounts = computed(() => this.value().items.map((l) => lineAmounts(l, this.invoice().taxesIncluded)));
  protected readonly lineTotals = computed(() => this.amounts().map((a) => invoiceTotals([a]).total));
  protected readonly totals = computed(() => invoiceTotals(this.amounts()));
  protected readonly saving = signal(false);

  constructor() {
    this.items.clear();
    protectUnsaved(() => this.form.dirty && !this.leaving);
    effect(() => {
      const i = this.invoice();
      // An answer that was on its way while this window saved is older than what is here.
      if (this.form.dirty || (this.loaded === i.id && i.version < this.version)) return;
      this.loaded = i.id;
      this.version = i.version;
      this.items.clear();
      for (const l of i.items) this.items.push(this.line({ ...l, unitPrice: l.unitPrice ?? '', discount: l.discount === '0.00' ? '' : l.discount, taxRateId: l.taxRateId ?? '', taxName: l.taxName ?? '' }));
      this.form.patchValue({ practitionerId: i.practitionerId ?? '', discountReason: i.discountReason ?? '', note: i.note ?? '' });
      this.form.markAsPristine();
    });
  }
  private leaving = false;

  private line(l: { serviceId: string | null; procedureId?: string | null; name: string; quantity: string; unitPrice: string; discount: string; taxRateId: string; taxName: string; taxRate: string } = { serviceId: null, name: '', quantity: '1', unitPrice: '', discount: '', taxRateId: '', taxName: '', taxRate: '0' }) {
    return this.fb.group({
      serviceId: [l.serviceId], procedureId: [l.procedureId ?? null], name: [l.name, Validators.required], quantity: [l.quantity, [Validators.required, Validators.pattern(/^(?!0+(\.0+)?$)\d{1,4}(\.\d{1,2})?$/)]], unitPrice: [l.unitPrice, Validators.pattern(AMOUNT)],
      discount: [l.discount, Validators.pattern(/^(\d{1,8}(\.\d{1,2})?|(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)%)$/)], taxRateId: [l.taxRateId], taxName: [l.taxName], taxRate: [l.taxRate],
    });
  }

  // ---- Lines
  protected readonly find = async (text: string): Promise<ComboOption<Service>[]> => {
    const words = text.toLowerCase().split(/\s+/);
    return (this.choices()?.services ?? []).filter((s) => words.every((w) => s.name.toLowerCase().includes(w))).slice(0, 12).map((value) => ({ label: value.name, detail: value.price ?? '', value }));
  };
  protected readonly typed = (text: string) => this.i18n.t('staff.bill.addTyped', { text });
  private add(line: ReturnType<InvoiceEditor['line']>): void {
    this.items.push(line);
    this.form.markAsDirty();
  }
  protected addService(s: Service): void {
    const tax = this.choices()?.taxes.find((t) => t.id === s.taxRateId);
    this.add(this.line({ serviceId: s.id, name: s.name, quantity: '1', unitPrice: s.price ?? '', discount: '', taxRateId: s.taxRateId ?? '', taxName: tax?.name ?? '', taxRate: tax?.rate ?? '0' }));
  }
  protected addTyped = (name: string) => this.add(this.line({ serviceId: null, name, quantity: '1', unitPrice: '', discount: '', taxRateId: '', taxName: '', taxRate: '0' }));
  protected remove(n: number): void {
    this.items.removeAt(n);
    this.form.markAsDirty();
  }
  protected taxChosen(n: number): void {
    const line = this.items.at(n), tax = this.choices()?.taxes.find((t) => t.id === line.controls.taxRateId.value);
    line.patchValue({ taxRate: tax?.rate ?? '0', taxName: tax?.name ?? '' });
  }

  // ---- Saving, issuing, throwing away
  private async store(): Promise<boolean> {
    if (!this.form.dirty) return true;
    const v = this.form.getRawValue();
    const saved = await this.state.submit(() => this.api.save(this.invoice().id, {
      version: this.version, practitionerId: v.practitionerId || null, discountReason: orNull(v.discountReason), note: orNull(v.note),
      items: v.items.map(({ serviceId, procedureId, name, quantity, unitPrice, discount, taxRateId }) => ({ serviceId, procedureId, name, quantity, unitPrice: unitPrice || null, discount: discount || '0', taxRateId: taxRateId || null })),
    }));
    if (!saved) return false;
    this.version = saved.version;
    return true;
  }
  protected async save(): Promise<void> {
    if (!(await this.store())) return;
    this.notices.saved();
    this.changed.emit();
  }
  protected async askIssue(): Promise<void> {
    this.action.reset();
    if (await this.store()) this.issueDialog().open();
  }
  protected async issue(): Promise<void> {
    const done = await this.action.submit(() => this.api.issue(this.invoice().id, this.version));
    this.issueDialog().close();
    if (done) this.changed.emit();
  }
  protected async discard(): Promise<void> {
    const done = await this.action.submit(() => this.api.discard(this.invoice().id, this.version));
    this.discardDialog().close();
    if (done === undefined) return;
    this.leaving = true;
    this.notices.saved();
    await this.router.navigate(['/billing']);
  }
}
