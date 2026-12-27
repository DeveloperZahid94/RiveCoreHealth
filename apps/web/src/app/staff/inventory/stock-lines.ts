import { afterNextRender, ChangeDetectionStrategy, Component, computed, ElementRef, inject, Injector, input, model, signal, viewChild } from '@angular/core';
import type { StockItem } from '@rivecore/contracts';
import { invoiceTotals, lineAmounts, pickBatches, toMinor } from '@rivecore/domain';
import { Alert, Combobox, type ComboOption, Field, Icon, InputDirective } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { MoneyPipe } from '../money';
import { StockApi } from '../stock-api';
import { BatchField } from './batch-field';
import { QUANTITY } from './stock-text';

export interface StockLine { key: number; item: StockItem; batchId: string; quantity: string; reason: string }
let seq = 0;
type Problem = '' | 'staff.stock.badQuantity' | 'staff.stock.notEnough' | 'staff.stock.sayWhy' | 'staff.stock.noPrice' | 'staff.stock.needsRx';

/** What this line costs, batch by batch, exactly as the invoice will say it. */
export function lineTotal(l: Pick<StockLine, 'item' | 'batchId' | 'quantity'>, taxesIncluded: boolean) {
  if (!QUANTITY.test(l.quantity)) return [];
  return (pickBatches(l.item.batches, l.batchId || null, l.quantity) ?? []).map(({ batch, quantity }) => lineAmounts({ quantity, unitPrice: batch.price ?? '0', discount: '', taxRate: l.item.taxRate }, taxesIncluded));
}

/**
 * Items with batch and quantity, found by name or by scanning. For moving and correcting ("move"),
 * counting ("count": every batch, with what was counted) and selling ("sale").
 */
@Component({
  selector: 'rc-stock-lines',
  imports: [Alert, BatchField, Combobox, Field, Icon, InputDirective, MoneyPipe, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <rc-combobox [label]="'staff.stock.find' | t" [placeholder]="'staff.stock.findHint' | t" [search]="find" [disabled]="!locationId()" (picked)="add($any($event))" />
    <p class="rc-muted" role="status">{{ note() }}</p>
    @if (lines().length) {
      <div class="lines">
        @for (l of lines(); track l.key; let n = $index) {
          <div class="line" [class.sale]="mode() === 'sale'" role="group" [attr.aria-label]="l.item.name">
            <div class="what"><strong>{{ l.item.name }}</strong><span class="rc-muted">
              @if (mode() === 'count') {{{ batchText(l) }}} @else {{{ 'staff.stock.available' | t: { n: l.item.quantity } }}}</span></div>
            @if (mode() !== 'count') {<rc-batch-field class="batch" [batches]="l.item.batches" [automatic]="mode() !== 'batch'" [batchId]="l.batchId" (batchIdChange)="change(n, { batchId: $event })" />}
            <rc-field class="quantity" [label]="(mode() === 'count' ? 'staff.stock.counted' : 'staff.stock.quantity') | t" [hint]="l.item.unit" [error]="shown() && problem(l) ? (problem(l) | t) : ''">
              <input #q rcInput inputmode="decimal" autocomplete="off" [value]="l.quantity" (input)="change(n, { quantity: q.value.trim() })" (keydown.enter)="$event.preventDefault(); box().focus()" /></rc-field>
            @if (mode() === 'sale') {<div class="amount"><span class="rc-muted">{{ 'staff.stock.amount' | t }}</span><span>{{ total(l) | money }}</span></div>}
            <button type="button" class="rc-btn rc-btn-quiet rc-btn-icon" [attr.aria-label]="'staff.stock.remove' | t: { name: l.item.name }" (click)="remove(n)"><rc-icon name="close" /></button>
            @if (l.item.allergies.length) {
              <div class="wide rc-stack"><rc-alert>{{ 'staff.pharmacy.allergy' | t: { names: l.item.allergies.join(', ') } }}</rc-alert>
                <rc-field [label]="'staff.pharmacy.allergyWhy' | t"><input #w rcInput maxlength="300" autocomplete="off" [value]="l.reason" (input)="change(n, { reason: w.value })" /></rc-field></div>
            }
          </div>
        }
      </div>
    }
  `,
  styles: `
    .lines { display: grid; } p { min-block-size: 1.5em; margin: 0; }
    .line { display: grid; grid-template-columns: minmax(10rem, 3fr) minmax(12rem, 3fr) minmax(7rem, 1fr) var(--rc-target); align-items: start; gap: var(--rc-space-3); padding-block: var(--rc-space-3); border-block-end: 1px solid var(--rc-border); }
    .line.sale { grid-template-columns: minmax(10rem, 3fr) minmax(12rem, 3fr) minmax(7rem, 1fr) minmax(6rem, auto) var(--rc-target); }
    .what, .amount { display: grid; gap: var(--rc-space-1); overflow-wrap: anywhere; } .amount { text-align: end; font-variant-numeric: tabular-nums; }
    .line > button { margin-block-start: calc(1lh + var(--rc-space-1)); } .wide { grid-column: 1 / -1; }
    @media (max-width: 900px) { .line, .line.sale { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) var(--rc-target); } .what { grid-column: 1 / -1; } .batch { grid-column: 1 / -1; } .line > button { grid-column: 3; } }
  `,
})
export class StockLines {
  readonly locationId = input.required<string | undefined>();
  readonly patientId = input<string | null>(null);
  readonly mode = input<'move' | 'batch' | 'count' | 'sale'>('move');
  readonly taxesIncluded = input(false);
  /** Show what is wrong: after the first try to save. */
  readonly shown = input(false);
  readonly lines = model.required<StockLine[]>();
  private readonly api = inject(StockApi);
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly box = viewChild.required(Combobox);
  protected readonly note = signal('');
  readonly ok = computed(() => this.lines().length > 0 && this.lines().every((l) => !this.problem(l)));

  protected readonly find = async (text: string): Promise<ComboOption<StockItem>[]> => {
    const at = this.locationId();
    return at ? (await this.api.findItems(at, text, this.patientId())).map((value) => ({ label: value.name, detail: this.i18n.t('staff.stock.available', { n: value.quantity }), value })) : [];
  };
  protected add(item: StockItem): void {
    this.note.set('');
    const mode = this.mode(), at = this.lines().findIndex((l) => l.item.id === item.id);
    if (mode === 'count') {
      if (at >= 0) return;
      if (!item.batches.length) return this.note.set(this.i18n.t('staff.stock.noneHere', { name: item.name }));
      this.lines.update((all) => [...all, ...item.batches.map((b) => ({ key: ++seq, item, batchId: b.id, quantity: '', reason: '' }))]);
      return this.focus(this.lines().length - item.batches.length);
    }
    if (at >= 0 && mode === 'sale') {
      // Scanned once more: one more of it. The field stays ready for the next scan.
      const { quantity } = this.lines()[at], next = QUANTITY.test(quantity) ? String(Number(quantity) + 1) : '1';
      this.change(at, { quantity: next });
      return this.note.set(this.i18n.t('staff.stock.oneMore', { name: item.name, n: next }));
    }
    if (!item.batches.length) return this.note.set(this.i18n.t('staff.stock.noneHere', { name: item.name }));
    this.lines.update((all) => [...all, { key: ++seq, item, batchId: mode === 'batch' ? item.batches[0].id : '', quantity: mode === 'sale' ? '1' : '', reason: '' }]);
    if (mode === 'sale') this.note.set(this.i18n.t('staff.stock.added', { name: item.name }));
    else this.focus(this.lines().length - 1);
  }
  private focus(line: number): void {
    afterNextRender({ read: () => this.host.querySelectorAll<HTMLInputElement>('.quantity input')[line]?.focus() }, { injector: this.injector });
  }
  protected change = (n: number, part: Partial<StockLine>) => this.lines.update((all) => all.map((l, i) => (i === n ? { ...l, ...part } : l)));
  protected remove = (n: number) => this.lines.update((all) => all.filter((_, i) => i !== n));
  protected batchText(l: StockLine): string {
    const b = l.item.batches.find((x) => x.id === l.batchId);
    return `${b?.number ?? this.i18n.t('staff.stock.noNumber')}, ${this.i18n.t('staff.stock.expected', { n: b?.quantity ?? '0' })}`;
  }
  protected total = (l: StockLine) => invoiceTotals(lineTotal(l, this.taxesIncluded())).total;

  problem(l: StockLine): Problem {
    if (this.mode() === 'count') return /^\d{1,7}(\.\d{1,2})?$/.test(l.quantity) ? '' : 'staff.stock.badQuantity';
    if (!QUANTITY.test(l.quantity)) return 'staff.stock.badQuantity';
    if (this.mode() === 'batch') return toMinor(l.quantity) > toMinor(l.item.batches.find((b) => b.id === l.batchId)?.quantity ?? '0') ? 'staff.stock.notEnough' : '';
    if (this.mode() === 'sale' && (l.item.prescriptionOnly || l.item.controlled)) return 'staff.stock.needsRx';
    const picked = pickBatches(l.item.batches, l.batchId || null, l.quantity);
    if (!picked) return 'staff.stock.notEnough';
    if (this.mode() !== 'sale') return '';
    if (picked.some((p) => p.batch.price === null)) return 'staff.stock.noPrice';
    return l.item.allergies.length && !l.reason.trim() ? 'staff.stock.sayWhy' : '';
  }
}
