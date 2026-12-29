import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Field, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { serverPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { onLiveChange } from '../live';
import { StockApi } from '../stock-api';

/** What was handed out and sold, to look something up or take it back. */
@Component({
  selector: 'rc-given-page',
  imports: [BranchPicker, DayPipe, Field, InputDirective, LoadState, Pager, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.pharmacy.given' | t }}</h1><rc-branch-picker /></div>
    <div class="rc-fields"><rc-field [label]="'staff.pharmacy.search' | t"><input #box rcInput type="search" maxlength="80" autocomplete="off" spellcheck="false" (input)="type(box.value)" /></rc-field></div>
    @if (branch.id()) {<rc-load-state [of]="list.data" />}
    @if (list.data.hasValue()) {
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.pharmacy.given' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.stock.when' | t }}</th><th scope="col">{{ 'staff.pharmacy.customer' | t }}</th><th scope="col">{{ 'staff.stockDoc.items' | t }}</th><th scope="col">{{ 'staff.pharmacy.documents' | t }}</th><th scope="col">{{ 'staff.stock.by' | t }}</th></tr></thead>
        <tbody>@for (d of list.rows(); track d.id) {
          <tr><th scope="row" class="rc-date"><a [routerLink]="['/pharmacy/given', d.id]">{{ d.day | day }}, {{ d.time }}</a></th><td>@if (d.patient; as p) {{{ p.fullName }}&ngsp;<span class="rc-muted">{{ p.mrn }}</span>} @else {{{ 'staff.pharmacy.counter' | t }}}</td><td>{{ d.items }}</td><td>{{ d.prescription }} {{ d.invoice }}</td><td>{{ d.by }}</td></tr>
        } @empty {<tr><td colspan="5">{{ (text() ? 'staff.items.notFound' : 'staff.pharmacy.noneGiven') | t }}</td></tr>}</tbody></table></div>
      <rc-pager [of]="list" />
    }
  `,
  styles: `.rc-page-head { margin: 0; } th a { display: inline-flex; align-items: center; min-block-size: var(--rc-target); }`,
})
export default class GivenPage {
  private readonly api = inject(StockApi);
  protected readonly branch = inject(BranchStore);
  protected readonly text = signal('');
  protected readonly list = serverPages({ params: () => { const branch = this.branch.id(); return branch ? { branch, text: this.text() } : undefined; }, load: (p, at) => this.api.given(p.branch, p.text, at.cursor) });
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    onLiveChange(this.branch.id, ['stock.changed'], () => this.list.data.reload());
  }
  protected type(text: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.text.set(text.trim()), 250);
  }
}
