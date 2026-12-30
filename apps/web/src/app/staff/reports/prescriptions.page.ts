import { ChangeDetectionStrategy, Component, computed, effect, inject, input, resource, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { RxReport } from '@rivecore/contracts';
import { addDays } from '@rivecore/domain';
import { Field, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { I18n, listPages, TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from '../clinic.store';
import { ClinicalApi } from '../clinical-api';
import { injectPeriod, ReportFrame, type Table } from '../report-frame';

/** What is prescribed, by medicine and by practitioner. Numbers only, no patients (RP-7). */
@Component({
  selector: 'rc-prescription-report',
  imports: [Field, InputDirective, LoadState, Pager, ReportFrame, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-report-frame [heading]="'staff.report.prescriptions' | t" kind="prescriptions" [period]="period()" [table]="table" [chosen]="chosen()">
    @if (store.can('report.operations')) {<rc-field rcFilter [label]="'staff.report.practitioner' | t"><select #d rcInput (change)="choose(d.value)"><option value="">{{ 'staff.frame.all' | t }}</option>@for (x of people(); track x.id) {<option [value]="x.id" [selected]="x.id === person()">{{ x.name }}</option>}</select></rc-field>}
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let r = data.value();
      <dl class="rc-card rc-facts">
        <div><dt>{{ 'staff.report.issued' | t }}</dt><dd>{{ r.prescriptions }}</dd></div><div><dt>{{ 'staff.report.cancelled' | t }}</dt><dd>{{ r.cancelled }}</dd></div>
        <div><dt>{{ 'staff.report.lines' | t }}</dt><dd>{{ r.medicines }}</dd></div><div><dt>{{ 'staff.report.overrides' | t }}</dt><dd>{{ r.overrides }}</dd></div>
        @if (r.notCollected !== null) {<div><dt>{{ 'staff.report.notCollected' | t }}</dt><dd>{{ r.notCollected }}</dd></div>}@if (r.substitutions !== null) {<div><dt>{{ 'staff.report.substitutions' | t }}</dt><dd>{{ r.substitutions }}</dd></div>}
      </dl>
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.byMedicine' | t"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'staff.report.medicine' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.times' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.quantity' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.overrides' | t }}</th></tr></thead>
        <tbody>@for (m of pages.rows(); track m.name) {<tr><th scope="row">{{ m.name }}</th><td class="rc-num">{{ m.times }}</td><td class="rc-num">{{ m.quantity }}</td><td class="rc-num">{{ m.overrides }}</td></tr>} @empty {<tr><td colspan="4">{{ 'staff.report.nothing' | t }}</td></tr>}</tbody></table></div><rc-pager [of]="pages" />
      @if (r.byPractitioner.length > 1) {
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.report.byPractitioner' | t"><table class="rc-table">
          <thead><tr><th scope="col">{{ 'staff.report.practitioner' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.issued' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.cancelled' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.lines' | t }}</th><th scope="col" class="rc-num">{{ 'staff.report.overrides' | t }}</th></tr></thead>
          <tbody>@for (p of r.byPractitioner; track p.id) {<tr><th scope="row">{{ p.name }}</th><td class="rc-num">{{ p.prescriptions }}</td><td class="rc-num">{{ p.cancelled }}</td><td class="rc-num">{{ p.medicines }}</td><td class="rc-num">{{ p.overrides }}</td></tr>}</tbody></table></div>
      }
    }
    </rc-report-frame>
  `,
  styles: `dl { margin: 0; } dd { font-size: var(--rc-text-xl); }`,
})
export default class PrescriptionReportPage {
  // In the address, so that Back, Reload and a bookmark work.
  readonly from = input<string>();
  readonly to = input<string>();
  readonly branch = input<string>();
  readonly person = input<string>();
  private readonly api = inject(ClinicalApi);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);
  protected readonly store = inject(ClinicStore);
  protected readonly period = injectPeriod(this.from, this.to, this.branch, (last) => addDays(last, -29));
  protected readonly data = resource({ params: () => ({ ...this.period(), practitionerId: this.person() ?? '' }), loader: ({ params }) => this.api.report(params) });
  protected readonly pages = listPages(() => (this.data.hasValue() ? this.data.value().byMedicine : []));
  /** Whoever appeared in a report of this visit to the page, so that choosing one does not empty the list. */
  protected readonly people = signal<{ id: string; name: string }[]>([]);

  constructor() {
    effect(() => {
      const found = this.data.hasValue() ? this.data.value().byPractitioner : [];
      this.people.update((all) => [...all, ...found.filter((p) => !all.some((x) => x.id === p.id))]);
    });
  }
  protected readonly chosen = computed(() => this.people().find((p) => p.id === this.person())?.name);
  protected choose = (person: string) => void this.router.navigate([], { queryParams: { person: person || null }, queryParamsHandling: 'merge' });
  /** The file holds everyone the person may see, whoever is chosen above. */
  protected readonly table = (r: RxReport): Table => {
    const t = (key: string) => this.i18n.t(key);
    return [
      [t('staff.report.medicine'), t('staff.report.times'), t('staff.report.quantity'), t('staff.report.overrides')], ...r.byMedicine.map((m) => [m.name, m.times, m.quantity, m.overrides]), [],
      ...(r.notCollected === null ? [] : [[t('staff.report.notCollected'), r.notCollected], [t('staff.report.substitutions'), r.substitutions], []]),
      [t('staff.report.practitioner'), t('staff.report.issued'), t('staff.report.cancelled'), t('staff.report.lines'), t('staff.report.overrides')], ...r.byPractitioner.map((p) => [p.name, p.prescriptions, p.cancelled, p.medicines, p.overrides]),
    ];
  };
}
