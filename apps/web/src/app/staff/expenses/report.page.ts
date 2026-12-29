import { ChangeDetectionStrategy, Component, computed, inject, input, resource } from '@angular/core';
import type { ExpenseReport } from '@rivecore/contracts';
import { LoadState, Stat, TableCards } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { ColumnChart } from '../column-chart';
import { ExpenseApi } from '../expense-api';
import { MoneyPipe } from '../money';
import { injectPeriod, ReportFrame, type Table } from '../report-frame';

const NAME = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }), SHORT = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' });
const date = (month: string) => new Date(`${month}-01T00:00:00Z`);

/** Where the money went, and how that compares with the budget (EX-7, EX-8). */
@Component({
  selector: 'rc-expense-report',
  imports: [ColumnChart, LoadState, MoneyPipe, ReportFrame, Stat, TableCards, TranslatePipe],
  providers: [MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-report-frame [heading]="'staff.expense.report' | t" kind="expenses" [period]="period()" [table]="table">
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        @let r = data.value();
        <ul class="rc-stats">
          <li><rc-stat icon="wallet" tone="brand" [value]="r.total | money" [label]="'staff.expense.spent' | t" /></li>
          <li><rc-stat icon="check" tone="success" [value]="r.paid | money" [label]="'staff.expense.paidOut' | t" /></li>
          <li><rc-stat icon="clock" [value]="r.open | money" [label]="'staff.expense.openNow' | t" /></li>
        </ul>
        @if (r.byMonth.length > 1) {<section class="rc-card"><h2>{{ 'staff.expense.byMonth' | t }}</h2><rc-column-chart [columns]="columns()" />
          <table class="rc-spoken"><caption>{{ 'staff.expense.byMonth' | t }}</caption><tbody>@for (m of r.byMonth; track m.month) {<tr><th scope="row">{{ name(m.month) }}</th><td>{{ m.amount | money }}</td></tr>}</tbody></table></section>}
        <section class="rc-card rc-stack"><h2>{{ 'staff.expense.categories' | t }}</h2>
          <ul class="bars">@for (c of shares(); track c.name) {<li><span class="who">{{ c.name }}</span><strong>{{ c.amount | money }}</strong><span class="bar" aria-hidden="true"><i [style.inline-size.%]="c.size" [class.over]="c.over"></i></span>
            @if (c.budget) {<small [class.over]="c.over">{{ (c.over ? 'staff.expense.overBudget' : 'staff.expense.ofBudget') | t: { amount: (c.budget | money) } }}</small>}</li>} @empty {<li class="rc-muted">{{ 'staff.expense.none' | t }}</li>}</ul></section>
        <div class="parts">
          @for (p of parts(); track p.label) {@if (p.rows.length) {<div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="p.label | t"><table class="rc-table"><thead><tr><th scope="col">{{ p.label | t }}</th><th scope="col" class="rc-num">{{ 'staff.expense.amount' | t }}</th></tr></thead>
            <tbody>@for (x of p.rows; track x.name) {<tr><th scope="row">{{ x.name }}</th><td class="rc-num">{{ x.amount | money }}</td></tr>}</tbody></table></div>}}
        </div>
      }
    </rc-report-frame>
  `,
  styles: `
    .bars { display: grid; gap: var(--rc-space-4); margin: 0; padding: 0; list-style: none; } .bars li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--rc-space-1) var(--rc-space-3); }
    .bar { grid-column: 1 / -1; overflow: hidden; block-size: 8px; border-radius: var(--rc-radius-pill); background: var(--rc-surface-sunken); } i { display: block; block-size: 100%; border-radius: inherit; background: var(--rc-brand); } i.over { background: var(--rc-danger); }
    small { grid-column: 1 / -1; color: var(--rc-text-muted); } small.over { color: var(--rc-danger); font-weight: 600; } .who { overflow-wrap: anywhere; }
    .parts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); align-items: start; gap: var(--rc-space-4); }
  `,
})
export default class ExpenseReportPage {
  readonly from = input<string>();
  readonly to = input<string>();
  readonly branch = input<string>();
  private readonly api = inject(ExpenseApi);
  private readonly i18n = inject(I18n);
  private readonly money = inject(MoneyPipe);
  protected readonly period = injectPeriod(this.from, this.to, this.branch, (last) => `${last.slice(0, 4)}-01-01`);
  protected readonly data = resource({ params: () => this.period(), loader: ({ params }) => this.api.report(params) });
  protected name = (month: string) => NAME.format(date(month));
  private readonly report = computed(() => (this.data.hasValue() ? this.data.value() : undefined));
  protected readonly columns = computed(() => (this.report()?.byMonth ?? []).map((m) => ({ label: SHORT.format(date(m.month)), value: Number(m.amount), text: this.money.transform(m.amount), title: this.name(m.month) })));
  /** With a budget: how much of it is used. Without: beside the largest. */
  protected readonly shares = computed(() => {
    const all = this.report()?.byCategory ?? [], most = Math.max(1, ...all.map((c) => Number(c.amount)));
    return all.map((c) => ({ ...c, size: Math.max(0, Math.min(100, (Number(c.amount) / (c.budget ? Number(c.budget) : most)) * 100)), over: !!c.budget && Number(c.amount) > Number(c.budget) }));
  });
  protected readonly parts = computed(() => { const r = this.report(); return r ? [{ label: 'staff.expense.payee', rows: r.byPayee }, { label: 'staff.expense.method', rows: r.byMethod }, { label: 'staff.branch', rows: r.byBranch.length > 1 ? r.byBranch : [] }] : []; });
  protected readonly table = (r: ExpenseReport): Table => [
    [this.i18n.t('staff.expense.category'), this.i18n.t('staff.expense.amount'), this.i18n.t('staff.expense.budget')], ...r.byCategory.map((c) => [c.name, c.amount, c.budget]), [],
    [this.i18n.t('staff.expense.byMonth'), this.i18n.t('staff.expense.amount')], ...r.byMonth.map((m) => [m.month, m.amount]), [], ...this.partsOf(r),
  ];
  private partsOf = (r: ExpenseReport): Table => [[this.i18n.t('staff.expense.payee'), this.i18n.t('staff.expense.amount')], ...r.byPayee.map((p) => [p.name, p.amount])];
}
