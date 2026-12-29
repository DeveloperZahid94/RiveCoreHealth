import { ChangeDetectionStrategy, Component, inject, linkedSignal, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Field, InputDirective, LoadState, TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { injectSaved } from '../forms';
import { onLiveChange } from '../live';
import { StockApi } from '../stock-api';

/** What was handed out and sold, to look something up or take it back. */
@Component({
  selector: 'rc-given-page',
  imports: [BranchPicker, DayPipe, Field, InputDirective, LoadState, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.pharmacy.given' | t }}</h1><rc-branch-picker /></div>
    <div class="rc-fields"><rc-field [label]="'staff.pharmacy.search' | t"><input #box rcInput type="search" maxlength="80" autocomplete="off" spellcheck="false" (input)="type(box.value)" /></rc-field></div>
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.pharmacy.given' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.stock.when' | t }}</th><th scope="col">{{ 'staff.pharmacy.customer' | t }}</th><th scope="col">{{ 'staff.stockDoc.items' | t }}</th><th scope="col">{{ 'staff.pharmacy.documents' | t }}</th><th scope="col">{{ 'staff.stock.by' | t }}</th></tr></thead>
        <tbody>@for (d of rows(); track d.id) {
          <tr><th scope="row" class="rc-date"><a [routerLink]="['/pharmacy/given', d.id]">{{ d.day | day }}, {{ d.time }}</a></th><td>@if (d.patient; as p) {{{ p.fullName }}&ngsp;<span class="rc-muted">{{ p.mrn }}</span>} @else {{{ 'staff.pharmacy.counter' | t }}}</td><td>{{ d.items }}</td><td>{{ d.prescription }} {{ d.invoice }}</td><td>{{ d.by }}</td></tr>
        } @empty {<tr><td colspan="5">{{ (text() ? 'staff.items.notFound' : 'staff.pharmacy.noneGiven') | t }}</td></tr>}</tbody></table></div>
      @if (more()) {<div><button type="button" class="rc-btn" [disabled]="busy()" (click)="next()">{{ 'staff.stock.older' | t }}</button></div>}
    }
  `,
  styles: `.rc-page-head { margin: 0; } th a { display: inline-flex; align-items: center; min-block-size: var(--rc-target); }`,
})
export default class GivenPage {
  private readonly api = inject(StockApi);
  private readonly notices = injectSaved();
  protected readonly branch = inject(BranchStore);
  protected readonly text = signal('');
  protected readonly data = resource({ params: () => { const branch = this.branch.id(); return branch ? { branch, text: this.text() } : undefined; }, loader: ({ params }) => this.api.given(params.branch, params.text) });
  protected readonly rows = linkedSignal(() => (this.data.hasValue() ? this.data.value().rows : []));
  protected readonly more = linkedSignal(() => this.data.hasValue() && this.data.value().more);
  protected readonly busy = signal(false);
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    onLiveChange(this.branch.id, ['stock.changed'], () => this.data.reload());
  }
  protected type(text: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.text.set(text.trim()), 250);
  }
  protected async next(): Promise<void> {
    const branch = this.branch.id();
    if (!branch) return;
    this.busy.set(true);
    try {
      const page = await this.api.given(branch, this.text(), this.rows().at(-1)?.id);
      this.rows.update((all) => [...all, ...page.rows]);
      this.more.set(page.more);
    } catch (e) {
      this.notices.failed(e);
    } finally {
      this.busy.set(false);
    }
  }
}
