import { ChangeDetectionStrategy, Component, computed, inject, resource, signal, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { ChangeEntry, LogKind, PatientLine } from '@rivecore/contracts';
import { addDays, localDay } from '@rivecore/domain';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, I18n, serverPages, TranslatePipe } from '@rivecore/web-core';
import { AdministrationApi, type LogFilter } from '../administration-api';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { saveCsv } from '../csv-file';
import { PatientFinder } from '../patients/patient-finder';
import { ACTION_LABEL, GROUPS, PURPOSE_LABEL } from './actions';
import en from './en.json';

/** Who changed what, and who opened which patient (NA-3 to NA-5). */
@Component({
  selector: 'rc-activity-page',
  imports: [Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager, PatientFinder, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.activity.title' | t }}</h1>
      @if (!clinic.guestUntil()) {<button type="button" class="rc-btn" [disabled]="file.busy()" [attr.aria-busy]="file.busy()" (click)="save()">{{ 'staff.frame.csv' | t }}</button>}</div>
    @if (file.summary()) {<rc-alert [requestId]="file.requestId()">{{ file.summary() }}</rc-alert>}
    <div class="rc-fields">
      <rc-field [label]="'staff.activity.show' | t"><select #k rcInput (change)="kind.set($any(k.value))"><option value="changes">{{ 'staff.activity.changes' | t }}</option><option value="records">{{ 'staff.activity.records' | t }}</option></select></rc-field>
      <rc-field [label]="'staff.frame.from' | t"><input #a rcInput type="date" [value]="from()" (change)="from.set(a.value || from())" /></rc-field>
      <rc-field [label]="'staff.frame.to' | t"><input #b rcInput type="date" [value]="to()" (change)="to.set(b.value || to())" /></rc-field>
      <rc-field [label]="'staff.activity.person' | t"><select #p rcInput (change)="person.set(p.value)"><option value="">{{ 'staff.frame.all' | t }}</option>@if (people.hasValue()) {@for (x of people.value(); track x.id) {<option [value]="x.id">{{ x.name }}</option>}}</select></rc-field>
      @if (kind() === 'changes') {<rc-field [label]="'staff.activity.about' | t"><select #g rcInput (change)="group.set(g.value)"><option value="">{{ 'staff.frame.all' | t }}</option>@for (x of groups; track x.label) {<option [value]="x.codes" [selected]="x.codes === group()">{{ x.label | t }}</option>}</select></rc-field>}
    </div>
    @if (kind() === 'records') {
      <div class="rc-row"><button type="button" class="rc-btn" (click)="choose()"><rc-icon name="search" />{{ (patient() ? 'staff.activity.otherPatient' : 'staff.activity.onePatient') | t }}</button>
        @if (patient(); as x) {<strong>{{ x.fullName }}</strong><button type="button" class="rc-btn rc-btn-quiet" (click)="patient.set(null)">{{ 'staff.activity.allPatients' | t }}</button>}</div>
    }
    @let list = kind() === 'changes' ? changes : records;
    <rc-load-state [of]="list.data" />
    @if (list.data.value()) {
    <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'staff.activity.title' | t">
      @if (kind() === 'changes') {
        <table class="rc-table"><thead><tr><th scope="col">{{ 'staff.activity.when' | t }}</th><th scope="col">{{ 'staff.activity.who' | t }}</th><th scope="col">{{ 'staff.activity.what' | t }}</th><th scope="col">{{ 'staff.activity.whom' | t }}</th><th scope="col">{{ 'staff.activity.details' | t }}</th></tr></thead>
          <tbody>@for (x of changes.rows(); track x.id) {<tr><td class="when">{{ when(x.at) }}</td><td>{{ who(x) }}</td><td>{{ what(x) | t }}</td>
            <td>@if (x.patientId && clinic.can('patient.view')) {<a [routerLink]="['/patients', x.patientId]">{{ x.subject }}</a>} @else {{{ x.subject }}}</td><td class="details">{{ details(x) }}@if (x.branch) {&ngsp;<span class="rc-muted">{{ x.branch }}</span>}</td></tr>}
          @empty {<tr><td colspan="5">{{ 'staff.activity.none' | t }}</td></tr>}</tbody></table>
      } @else {
        <table class="rc-table"><thead><tr><th scope="col">{{ 'staff.activity.when' | t }}</th><th scope="col">{{ 'staff.activity.who' | t }}</th><th scope="col">{{ 'staff.activity.patient' | t }}</th><th scope="col">{{ 'staff.activity.opened' | t }}</th></tr></thead>
          <tbody>@for (x of records.rows(); track x.id) {<tr><td class="when">{{ when(x.at) }}</td><td>{{ x.actor }}</td>
            <td><a [routerLink]="['/patients', x.patientId]">{{ x.patient }}</a>&ngsp;<span class="rc-muted">{{ x.mrn }}</span></td><td>{{ purpose[x.purpose] ?? x.purpose | t }} @if (x.restricted) {<span class="rc-badge"><rc-icon name="lock" />{{ 'staff.patient.restricted' | t }}</span>}</td></tr>}
          @empty {<tr><td colspan="4">{{ 'staff.activity.none' | t }}</td></tr>}</tbody></table>
      }
    </div>
    <rc-pager [of]="list" />
    }
    <rc-dialog [heading]="'staff.activity.onePatient' | t" (closed)="finding.set(false)">
      @if (finding()) {<rc-patient-finder [pick]="true" (picked)="patient.set($event); dialog().close()" />}
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.close' | t }}</button>
    </rc-dialog>
  `,
  styles: `.rc-page-head { margin: 0; } .when { white-space: nowrap; } .details { max-inline-size: 28rem; overflow-wrap: anywhere; }`,
})
export default class ActivityPage {
  private readonly api = inject(AdministrationApi);
  private readonly i18n = inject(I18n);
  private readonly zone = inject(BranchStore).branch()?.timezone ?? 'UTC';
  protected readonly clinic = inject(ClinicStore);
  protected readonly groups = GROUPS;
  protected readonly purpose = PURPOSE_LABEL;
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly finding = signal(false);
  protected readonly people = resource({ loader: () => this.api.people() });

  protected readonly kind = signal<LogKind>('changes');
  protected readonly to = signal(localDay(new Date(), this.zone));
  protected readonly from = signal(addDays(this.to(), -6));
  protected readonly person = signal('');
  protected readonly group = signal('');
  protected readonly patient = signal<PatientLine | null>(null);
  private readonly filter = computed((): LogFilter => ({
    from: this.from(), to: this.to(), userId: this.person() || null, ...(this.kind() === 'changes' ? { group: this.group() || null } : { patientId: this.patient()?.id ?? null }),
  }));

  protected readonly changes = serverPages({ params: () => (this.kind() === 'changes' ? this.filter() : undefined), load: (p, at) => this.api.log('changes', p, at.cursor) });
  protected readonly records = serverPages({ params: () => (this.kind() === 'records' ? this.filter() : undefined), load: (p, at) => this.api.log('records', p, at.cursor) });
  protected readonly file = new FormState(inject(FormBuilder).group({}));

  constructor() {
    inject(I18n).add(en);
  }
  protected choose(): void {
    this.finding.set(true);
    this.dialog().open();
  }

  /** On the clinic's clock, whatever this computer's is. */
  private readonly clock = new Intl.DateTimeFormat('en-GB', { timeZone: this.zone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  protected when = (at: string) => this.clock.format(new Date(at));
  protected what = (x: ChangeEntry) => ACTION_LABEL[x.action] ?? x.action;
  protected who = (x: ChangeEntry) => x.actor ?? this.i18n.t('staff.activity.system');
  /** The recorded values, for people who look for one in particular. */
  protected details = (x: ChangeEntry) => Object.entries(x.changes).map(([k, v]) => `${k.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`)}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ');

  protected async save(): Promise<void> {
    const kind = this.kind(), filter = this.filter(), t = (key: string) => this.i18n.t(key), name = `activity-${kind}-${filter.from}-${filter.to}`;
    if (kind === 'changes') {
      const page = await this.file.submit(() => this.api.exportLog('changes', filter));
      if (page) saveCsv(name, [[t('staff.activity.when'), t('staff.activity.who'), t('staff.activity.what'), t('staff.activity.whom'), t('staff.branch'), t('staff.activity.details')], ...page.items.map((x) => [x.at, this.who(x), t(this.what(x)), x.subject, x.branch, this.details(x)])]);
    } else {
      const page = await this.file.submit(() => this.api.exportLog('records', filter));
      if (page) saveCsv(name, [[t('staff.activity.when'), t('staff.activity.who'), t('staff.activity.patient'), t('staff.activity.number'), t('staff.activity.opened')], ...page.items.map((x) => [x.at, x.actor, x.patient, x.mrn, t(PURPOSE_LABEL[x.purpose] ?? x.purpose)])]);
    }
  }
}
