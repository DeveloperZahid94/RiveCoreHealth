import { ChangeDetectionStrategy, Component, computed, inject, input, resource, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { STOCK_VIEWS, type StockView } from '@rivecore/contracts';
import { Alert, Field, Icon, InputDirective, LoadState, TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { onLiveChange } from '../live';
import { MoneyPipe } from '../money';
import { StockApi } from '../stock-api';

const VIEW_LABEL: Record<StockView, string> = { all: 'staff.stock.all', low: 'staff.stock.low', expiring: 'staff.stock.expiring', expired: 'staff.stock.expired' };

/** What the branch has, what runs out, what expires (IN-4, IN-8, IN-9). */
@Component({
  selector: 'rc-stock-page',
  imports: [Alert, BranchPicker, DayPipe, Field, Icon, InputDirective, LoadState, MoneyPipe, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.stock.title' | t }}</h1>
      <div class="rc-row"><rc-branch-picker />
        @if (store.movesStock()) {<a class="rc-btn" routerLink="/inventory/change">{{ 'staff.change.title' | t }}</a><a class="rc-btn rc-btn-primary" routerLink="/inventory/receive"><rc-icon name="plus" />{{ 'staff.receive.title' | t }}</a>}</div></div>
    <div class="rc-fields">
      <rc-field [label]="'staff.items.search' | t"><input #box rcInput type="search" maxlength="80" autocomplete="off" spellcheck="false" (input)="type(box.value)" /></rc-field>
      <div role="group" class="rc-segment views" [attr.aria-label]="'staff.stock.show' | t">
        @for (v of views; track v) {<button type="button" class="rc-btn" [attr.aria-pressed]="shown() === v" (click)="show(v)">{{ label[v] | t }}@if (v !== 'all' && counts()[v]; as n) { ({{ n }})}</button>}
      </div>
    </div>
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      @let d = data.value();
      <p class="rc-muted">{{ 'staff.stock.worth' | t }} {{ d.value | money }}</p>
      @if (d.more) {<rc-alert kind="info">{{ 'staff.stock.tooMany' | t }}</rc-alert>}
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.stock.title' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.stock.item' | t }}</th><th scope="col" class="rc-num">{{ 'staff.stock.onHand' | t }}</th><th scope="col" class="rc-num">{{ 'staff.items.reorder' | t }}</th><th scope="col">{{ 'staff.stock.nextExpiry' | t }}</th><th scope="col" class="rc-num">{{ 'staff.stock.value' | t }}</th></tr></thead>
        <tbody>
          @for (i of d.rows; track i.id) {
            <tr><th scope="row"><a [routerLink]="['/inventory/stock', i.id]">{{ i.name }}</a>@if (i.category) {&ngsp;<span class="rc-muted">{{ i.category }}</span>}</th>
              <td class="rc-num">{{ i.quantity }} {{ i.unit }}@if (i.low) {<br /><span class="rc-badge rc-badge-warning"><rc-icon name="alert" />{{ 'staff.stock.low' | t }}</span>}</td>
              <td class="rc-num">{{ i.reorderLevel }}</td>
              <td>@if (i.nextExpiry) {{{ i.nextExpiry | day }}}@if (i.near !== '0') {<br /><span class="rc-badge rc-badge-warning"><rc-icon name="clock" />{{ 'staff.stock.nearN' | t: { n: i.near } }}</span>}@if (i.expired !== '0') {<br /><span class="rc-badge rc-badge-danger"><rc-icon name="alert" />{{ 'staff.stock.expiredN' | t: { n: i.expired } }}</span>}</td>
              <td class="rc-num">{{ i.value | money }}</td></tr>
          } @empty {<tr><td colspan="5">{{ (text() || shown() !== 'all' ? 'staff.items.notFound' : 'staff.stock.none') | t }}</td></tr>}
        </tbody></table></div>
    }
  `,
  styles: `.rc-page-head { margin: 0; } .views { align-self: end; justify-self: start; } th a { display: inline-flex; align-items: center; min-block-size: var(--rc-target); }`,
})
export default class StockPage {
  readonly view = input<string>();
  private readonly api = inject(StockApi);
  private readonly router = inject(Router);
  protected readonly branch = inject(BranchStore);
  protected readonly store = inject(ClinicStore);
  protected readonly views = STOCK_VIEWS;
  protected readonly label = VIEW_LABEL;
  protected readonly shown = computed(() => STOCK_VIEWS.find((v) => v === this.view()) ?? 'all');
  protected readonly text = signal('');
  protected readonly data = resource({
    params: () => { const branch = this.branch.id(); return branch ? { branch, view: this.shown(), text: this.text() } : undefined; },
    loader: ({ params }) => this.api.stock(params.branch, params.view, params.text),
  });
  protected readonly counts = computed((): Record<StockView, number> => ({ all: 0, low: 0, expiring: 0, expired: 0, ...(this.data.hasValue() ? this.data.value() : {}) }));
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    onLiveChange(this.branch.id, ['stock.changed'], () => this.data.reload());
  }
  protected show = (view: StockView) => void this.router.navigate([], { queryParams: { view: view === 'all' ? null : view } });
  protected type(text: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.text.set(text.trim()), 250);
  }
}
