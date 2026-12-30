import { ChangeDetectionStrategy, Component, computed, inject, input, type Signal } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { Router } from '@angular/router';
import type { ReportKind } from '@rivecore/contracts';
import { localDay } from '@rivecore/domain';
import { Alert, Field, InputDirective } from '@rivecore/ui';
import { FormState, I18n, TranslatePipe } from '@rivecore/web-core';
import { dayText } from './appointment-text';
import { BillingApi, type Period } from './billing-api';
import { BranchStore } from './branch.store';
import { ClinicStore } from './clinic.store';
import { saveCsv, type Table } from './csv-file';

export type { Table };

/** The period in the address, so that Back, Reload and a bookmark work. Days are the branch's days. */
export function injectPeriod(from: () => string | undefined, to: () => string | undefined, branch: () => string | undefined, first: (last: string) => string): Signal<Period> {
  const branches = inject(BranchStore);
  return computed(() => {
    const last = to() || localDay(new Date(), branches.branch()?.timezone ?? 'UTC');
    return { from: from() || first(last), to: last, branchId: branch() ?? '' };
  });
}
export const monthStart = (day: string) => `${day.slice(0, 8)}01`;

/** What every report has: a heading, the period, the branch, print and a file (RP-6). */
@Component({
  selector: 'rc-report-frame',
  imports: [Alert, Field, InputDirective, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @let p = period();
    <div class="rc-page-head"><h1 class="rc-page-title">{{ heading() }}</h1>
      <div class="rc-row screen"><button type="button" class="rc-btn" [disabled]="state.busy()" [attr.aria-busy]="state.busy()" (click)="save()">{{ 'staff.frame.csv' | t }}</button>
        <button type="button" class="rc-btn" (click)="print()">{{ 'staff.frame.print' | t }}</button></div></div>
    <p class="paper">{{ about() }}</p>
    @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
    @if (dates() || (byBranch() && branches.all().length > 1)) {
      <div class="rc-fields screen">
        @if (dates()) {
          <rc-field [label]="'staff.frame.from' | t"><input #a rcInput type="date" [value]="p.from" (change)="show({ from: a.value })" /></rc-field>
          <rc-field [label]="'staff.frame.to' | t"><input #b rcInput type="date" [value]="p.to" (change)="show({ to: b.value })" /></rc-field>
        }
        @if (byBranch() && branches.all().length > 1) {<rc-field [label]="'staff.branch' | t"><select #c rcInput (change)="show({ branch: c.value })"><option value="">{{ 'staff.frame.all' | t }}</option>@for (x of branches.all(); track x.id) {<option [value]="x.id" [selected]="x.id === p.branchId">{{ x.name }}</option>}</select></rc-field>}
        <ng-content select="[rcFilter]" />
      </div>
    }
    <ng-content />
  `,
  styles: `.rc-page-head, .paper { margin: 0; } .paper { display: none; } @media print { .screen { display: none; } .paper { display: block; } }`,
})
export class ReportFrame<T = unknown> {
  readonly heading = input.required<string>();
  readonly kind = input.required<ReportKind>();
  readonly period = input.required<Period>();
  /** The rows of the file, with headings. */
  readonly table = input.required<(data: T) => Table>();
  readonly dates = input(true);
  /** One branch can be chosen. */
  readonly byBranch = input(true);
  /** On paper: who was chosen in a filter of the report's own. */
  readonly chosen = input<string | undefined>();
  private readonly api = inject(BillingApi);
  private readonly router = inject(Router);
  protected readonly branches = inject(BranchStore);
  protected readonly state = new FormState(inject(FormBuilder).group({}));

  private readonly clinic = inject(ClinicStore);
  /** On paper these words stand in for the fields: a print shows what was chosen, not how. */
  protected readonly about = computed(() => {
    const p = this.period(), all = this.branches.all(), branch = all.find((b) => b.id === p.branchId) ?? (all.length === 1 ? all[0] : undefined);
    return [this.clinic.name(), this.dates() ? (p.from === p.to ? dayText(p.to) : `${dayText(p.from)} – ${dayText(p.to)}`) : dayText(p.to),
      this.byBranch() ? (branch?.name ?? this.i18n.t('staff.frame.allBranches')) : null, this.chosen()].filter(Boolean).join(' · ');
  });
  private readonly i18n = inject(I18n);

  protected show = (change: Record<string, string>) => void this.router.navigate([], { queryParams: Object.fromEntries(Object.entries(change).map(([k, v]) => [k, v || null])), queryParamsHandling: 'merge' });
  protected print = () => window.print();
  protected async save(): Promise<void> {
    const p = this.period(), data = await this.state.submit(() => this.api.export<T>(this.kind(), p));
    if (data !== undefined) saveCsv(`${this.kind().replace('_', '-')}-${this.dates() ? `${p.from}-` : ''}${p.to}`, this.table()(data));
  }
}
