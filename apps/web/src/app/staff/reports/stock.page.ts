import { ChangeDetectionStrategy, Component, computed, inject, input, resource } from '@angular/core';
import type { ControlledReport, ExpiryReport, MovementReport, PharmacyReport, PurchasesReport, StockReport } from '@rivecore/contracts';
import { LoadState, Pager, TableCards } from '@rivecore/ui';
import { I18n, listPages, TranslatePipe } from '@rivecore/web-core';
import { dayText } from '../appointment-text';
import { ITEM_KIND_LABEL, MOVE_LABEL, REASON_LABEL } from '../inventory/stock-text';
import { MoneyPipe } from '../money';
import { injectPeriod, monthStart, ReportFrame, type Table } from '../report-frame';
import { StockApi } from '../stock-api';

interface Reports { stock: StockReport; expiry: ExpiryReport; movement: MovementReport; purchases: PurchasesReport; pharmacy: PharmacyReport; controlled: ControlledReport }
type Kind = keyof Reports;
/** What a column holds: words, a number, an amount, a day. */
type Column = [label: string, holds: 'text' | 'number' | 'money' | 'day'];
interface Part { columns: Column[]; rows: (string | null)[][] }
interface View { facts: [label: string, value: string][]; parts: Part[] }

const HEADING: Record<Kind, string> = { stock: 'staff.report.stock', expiry: 'staff.report.expiry', movement: 'staff.report.movement', purchases: 'staff.report.purchases', pharmacy: 'staff.report.pharmacy', controlled: 'staff.report.controlled' };
const TEXT: Record<Kind, string> = { stock: 'staff.report.stockText', expiry: 'staff.report.expiryText', movement: 'staff.report.movementText', purchases: 'staff.report.purchasesText', pharmacy: 'staff.report.pharmacyText', controlled: 'staff.report.controlledText' };
const ITEM: Column = ['staff.stock.item', 'text'], QUANTITY: Column = ['staff.stock.quantity', 'number'], VALUE: Column = ['staff.stock.value', 'money'], COST: Column = ['staff.stock.cost', 'money'], BRANCH: Column = ['staff.branch', 'text'];

const right = ([, holds]: Column) => holds === 'number' || holds === 'money';

/** One table of a report, in pages. */
@Component({
  selector: 'rc-stock-table',
  imports: [Pager, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @let p = part();
    <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="name()"><table class="rc-table">
      <thead><tr>@for (c of p.columns; track c[0]) {<th scope="col" [class.rc-num]="right(c)">{{ c[0] | t }}</th>}</tr></thead>
      <tbody>@for (r of pages.rows(); track $index) {<tr>@for (c of p.columns; track c[0]; let n = $index) {<td [class.rc-num]="right(c)">{{ show(r[n], c) }}</td>}</tr>} @empty {<tr><td [attr.colspan]="p.columns.length">{{ 'staff.report.nothingHere' | t }}</td></tr>}</tbody></table></div>
    <rc-pager [of]="pages" />
  `,
  providers: [MoneyPipe],
})
class StockTable {
  readonly part = input.required<Part>();
  readonly name = input.required<string>();
  private readonly money = inject(MoneyPipe);
  protected readonly pages = listPages(() => this.part().rows);
  protected readonly right = right;
  protected show = (value: string | null, [, holds]: Column) => (value === null ? '' : holds === 'money' ? this.money.transform(value) : holds === 'day' ? dayText(value) : value);
}

/** The six reports about stock and pharmacy. They differ only in their columns, on the screen and in the file (RP-5). */
@Component({
  selector: 'rc-stock-report',
  imports: [LoadState, ReportFrame, StockTable, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-report-frame [heading]="heading[kind()] | t" [kind]="kind()" [period]="period()" [table]="$any(table)" [dates]="kind() !== 'stock' && kind() !== 'expiry'">
      <p class="rc-muted screen">{{ text[kind()] | t: { n: days() } }}</p>
      <rc-load-state [of]="data" />
      @if (view(); as v) {
        @if (v.facts.length) {<dl class="rc-card rc-facts">@for (f of v.facts; track f[0]) {<div><dt>{{ f[0] | t }}</dt><dd>{{ f[1] }}</dd></div>}</dl>}
        @for (p of v.parts; track $index) {
          <rc-stock-table [part]="p" [name]="heading[kind()] | t" />
        }
      }
    </rc-report-frame>
  `,
  providers: [MoneyPipe],
  styles: `dl { margin: 0; } dd { font-size: var(--rc-text-lg); } @media print { .screen { display: none; } }`,
})
export default class StockReportPage {
  readonly kind = input.required<Kind>();
  readonly from = input<string>();
  readonly to = input<string>();
  readonly branch = input<string>();
  private readonly api = inject(StockApi);
  private readonly i18n = inject(I18n);
  private readonly money = inject(MoneyPipe);
  protected readonly heading = HEADING;
  protected readonly text = TEXT;
  protected readonly period = injectPeriod(this.from, this.to, this.branch, monthStart);
  protected readonly data = resource({ params: () => ({ kind: this.kind(), ...this.period() }), loader: async ({ params: { kind, ...p } }) => ({ kind, report: await this.api.report<Reports[Kind]>(kind, p) }) });
  protected readonly view = computed(() => { const d = this.data.hasValue() ? this.data.value() : null; return d && d.kind === this.kind() ? this.build(d.kind, d.report) : null; });
  protected readonly days = computed(() => { const d = this.data.hasValue() ? this.data.value() : null; return d?.kind === 'expiry' ? (d.report as ExpiryReport).days : 0; });

  /** The same rows for the file: amounts without the currency, days as they sort. */
  protected readonly table = (report: Reports[Kind]): Table => this.build(this.kind(), report).parts.flatMap((p) => [p.columns.map(([label]) => this.i18n.t(label)), ...p.rows, []]);

  private build<K extends Kind>(kind: K, report: Reports[K]): View {
    const t = (key: string) => this.i18n.t(key), many = (n: string, unit: string) => `${n} ${unit}`, cash = (amount: string) => this.money.transform(amount);
    const make: { [P in Kind]: (r: Reports[P]) => View } = {
      stock: (r) => ({
        facts: [['staff.stock.value', cash(r.value)], ...(Number(r.onTheWay) ? [['staff.report.onTheWay', cash(r.onTheWay)] as [string, string]] : [])],
        parts: [{ columns: [['staff.stock.kindOf', 'text'], VALUE], rows: r.byKind.map((x) => [t(ITEM_KIND_LABEL[x.kind]), x.value]) },
          { columns: [ITEM, BRANCH, QUANTITY, VALUE], rows: r.rows.map((x) => [x.low ? `${x.name} (${t('staff.stock.low')})` : x.name, x.branch, many(x.quantity, x.unit), x.value]) }],
      }),
      expiry: (r) => ({
        facts: [['staff.report.expiredValue', cash(r.expired)], ['staff.report.expiringValue', cash(r.expiring)]],
        parts: [{ columns: [ITEM, ['staff.stock.batch', 'text'], ['staff.stock.expires', 'day'], ['staff.order.status', 'text'], BRANCH, ['staff.stock.place', 'text'], QUANTITY, VALUE],
          rows: r.rows.map((x) => [x.name, x.batch, x.expiresOn, t(x.expired ? 'staff.stock.expired' : 'staff.stock.expiring'), x.branch, x.location, many(x.quantity, x.unit), x.value]) }],
      }),
      movement: (r) => ({
        facts: [],
        parts: [{ columns: [ITEM, ['staff.report.opening', 'number'], ['staff.report.in', 'number'], ['staff.report.sold', 'number'], ['staff.report.moved', 'number'], ['staff.report.adjusted', 'number'], ['staff.report.sentBack', 'number'], ['staff.report.closing', 'number']],
          rows: r.rows.map((x) => [`${x.name} (${x.unit})`, x.opening, x.received, x.sold, x.moved, x.adjusted, x.returned, x.closing]) }],
      }),
      purchases: (r) => ({
        facts: [['staff.report.bought', cash(r.cost)]],
        parts: [{ columns: [['staff.supplier.one', 'text'], COST], rows: r.bySupplier.map((x) => [x.name ?? t('staff.report.unknownSupplier'), x.cost]) }, { columns: [ITEM, QUANTITY, COST], rows: r.byItem.map((x) => [x.name, many(x.quantity, x.unit), x.cost]) }],
      }),
      pharmacy: (r) => ({
        facts: [['staff.report.revenue', cash(r.revenue)], ['staff.stock.cost', cash(r.cost)], ['staff.report.margin', cash(r.margin)], ['staff.report.rxHanded', String(r.prescriptions)], ['staff.report.sales', String(r.sales)]],
        parts: [{ columns: [ITEM, QUANTITY, ['staff.report.revenue', 'money'], COST, ['staff.report.margin', 'money']], rows: r.rows.map((x) => [x.name, many(x.quantity, x.unit), x.revenue, x.cost, x.margin]) }],
      }),
      controlled: (r) => ({
        facts: [],
        parts: [{ columns: [['staff.stock.when', 'day'], ITEM, ['staff.stock.what', 'text'], QUANTITY, ['staff.report.balance', 'number'], ['staff.stock.batch', 'text'], ['staff.report.patientOr', 'text'], ['staff.report.prescriptions', 'text'], ['staff.report.prescriber', 'text'], BRANCH, ['staff.stock.by', 'text']],
          rows: r.rows.map((x) => [x.day, x.item, t(MOVE_LABEL[x.kind]) + (x.reason ? `: ${t(REASON_LABEL[x.reason])}` : ''), many(x.quantity, x.unit), x.balance, x.batch, x.patient ?? x.supplier, x.prescription, x.prescriber, x.branch, x.by]) }],
      }),
    };
    return make[kind](report);
  }
}
