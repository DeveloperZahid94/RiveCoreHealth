import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, resource, signal, viewChild } from '@angular/core';
import { FormBuilder, NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import type { SqlRows, SqlTables, SqlTrial } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager, Stat, TableCards, TabPage, TabPages } from '@rivecore/ui';
import { FormState, I18n, listPages, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PlatformApi, size } from './platform-api';
import { ProofFields, proofControls, proofOf } from './proof-fields';

/** Is the database well, and questions to it (docs 9.7). Reading is free of risk; a change is tried first, shown, and then confirmed. */
@Component({
  selector: 'rc-database-page',
  imports: [Alert, DatePipe, DecimalPipe, Dialog, Field, Icon, InputDirective, LoadState, Pager, ProofFields, ReactiveFormsModule, Stat, TableCards, TabPage, TabPages, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'platform.db.title' | t }}</h1><button type="button" class="rc-btn" (click)="health.reload()">{{ 'platform.ops.again' | t }}</button></div>
    <rc-tabs [label]="'platform.db.parts' | t">
      <rc-tab-page key="health" [label]="'platform.db.health' | t">
        <rc-load-state [of]="health" />
        @if (health.hasValue()) {
          @let h = health.value();
          @let c = h.connections;
          @if (c.waiting || c.stuck) {<rc-alert kind="warning">{{ 'platform.db.held' | t: { waiting: c.waiting, stuck: c.stuck } }}</rc-alert>}
          <ul class="rc-stats">
            <li><rc-stat icon="users" [tone]="c.total > c.max * 0.8 ? 'danger' : 'success'" [value]="c.total + ' / ' + c.max" [label]="'platform.db.connections' | t" /></li>
            <li><rc-stat icon="check" [tone]="h.cacheHit !== null && h.cacheHit < 90 ? 'warning' : 'success'" [value]="h.cacheHit === null ? '–' : h.cacheHit + '%'" [label]="'platform.db.memory' | t" /></li>
            <li><rc-stat icon="box" tone="info" [value]="size(h.sizeBytes)" [label]="'platform.db.size' | t" /></li>
            <li><rc-stat icon="clock" [tone]="c.longestSeconds > 60 ? 'warning' : 'success'" [value]="c.longestSeconds + ' s'" [label]="'platform.db.longest' | t" /></li>
            <li><rc-stat icon="alert" [tone]="h.deadlocks ? 'warning' : 'success'" [value]="h.deadlocks" [label]="'platform.db.deadlocks' | t" /></li>
          </ul>
          <p class="rc-muted">{{ 'platform.db.about' | t: { version: h.version, date: (h.startedAt | date: 'd MMM y, HH:mm') ?? '', migration: h.migration } }}</p>
          <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.db.tables' | t"><table class="rc-table">
            <thead><tr><th scope="col">{{ 'platform.db.table' | t }}</th><th scope="col" class="rc-num">{{ 'platform.db.rows' | t }}</th><th scope="col" class="rc-num">{{ 'platform.db.size' | t }}</th><th scope="col" class="rc-num">{{ 'platform.db.index' | t }}</th><th scope="col">{{ 'platform.db.cleaned' | t }}</th></tr></thead>
            <tbody>@for (x of tables.rows(); track x.name) {<tr><th scope="row">{{ x.name }}</th><td class="rc-num">{{ x.rows | number }}</td><td class="rc-num">{{ size(x.bytes) }}</td><td class="rc-num">{{ size(x.indexBytes) }}</td>
              <td>@if (x.needsCleaning) {<span class="rc-badge rc-badge-warning">{{ 'platform.db.needsCleaning' | t }}</span>} @else {{{ x.cleanedAt | date: 'd MMM y, HH:mm' }}}</td></tr>}</tbody></table></div><rc-pager [of]="tables" />
        }
      </rc-tab-page>
      <rc-tab-page key="ask" [label]="'platform.db.ask' | t">
        <rc-load-state [of]="known" />
        @if (known.hasValue()) {
          @let k = known.value();
          <div class="ask">
            <div class="rc-stack">
              <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="run()" novalidate>
                <rc-field [label]="'platform.audit.clinic' | t" [hint]="'platform.db.clinicHint' | t"><select rcInput formControlName="clinicId"><option value="">{{ 'platform.db.all' | t }}</option>@for (x of k.clinics; track x.id) {<option [value]="x.id">{{ x.name }}</option>}</select></rc-field>
                <rc-field [label]="'platform.db.statement' | t" [hint]="'platform.db.statementHint' | t" [error]="state.error('sql')" [required]="true"><textarea rcInput class="sql" rows="6" formControlName="sql" spellcheck="false" autocapitalize="none" autocomplete="off" (keydown.control.enter)="run()"></textarea></rc-field>
                @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
                <div class="rc-row"><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()"><rc-icon name="play" />{{ 'platform.db.run' | t }}</button>
                  @for (e of examples; track e.label) {<button type="button" class="rc-btn rc-btn-quiet" (click)="form.controls.sql.setValue(e.sql)">{{ e.label | t }}</button>}</div>
              </form>
              <div role="status">@if (result(); as r) {<p class="rc-muted">{{ (r.more ? 'platform.db.firstRows' : 'platform.db.found') | t: { n: r.rows.length } }}</p>}</div>
              @if (result(); as r) {@if (r.rows.length) {
                <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.db.result' | t"><table class="rc-table rc-table-compact wide"><thead><tr>@for (x of r.columns; track $index) {<th scope="col">{{ x }}</th>}</tr></thead>
                  <tbody>@for (row of rows.rows(); track $index) {<tr>@for (x of row; track $index) {<td>{{ x }}</td>}</tr>}</tbody></table></div><rc-pager [of]="rows" />
              }}
            </div>
            <section class="rc-card tables" aria-labelledby="db-tables"><h2 id="db-tables">{{ 'platform.db.tables' | t }}</h2><p class="rc-muted">{{ 'platform.db.patientsHint' | t }}</p>
              @for (x of k.tables; track x.name) {<details><summary>{{ x.name }} @if (x.patients) {<span class="rc-badge rc-badge-warning">{{ 'platform.db.patients' | t }}</span>} @else if (x.change) {<span class="rc-badge">{{ 'platform.db.changeable' | t }}</span>}</summary><p>{{ columns(x) }}</p></details>}</section>
          </div>
        }
      </rc-tab-page>
      <rc-tab-page key="changes" [label]="'platform.db.changes' | t">
        @if (known.hasValue()) {
          @if (known.value().changes.length) {<div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.db.changes' | t"><table class="rc-table">
            <thead><tr><th scope="col">{{ 'platform.audit.when' | t }}</th><th scope="col">{{ 'platform.audit.who' | t }}</th><th scope="col">{{ 'platform.audit.clinic' | t }}</th><th scope="col">{{ 'platform.db.statement' | t }}</th><th scope="col" class="rc-num">{{ 'platform.db.rows' | t }}</th></tr></thead>
            <tbody>@for (x of changes.rows(); track x.id) {<tr><td>{{ x.at | date: 'd MMM y, HH:mm' }}</td><th scope="row">{{ x.admin }}</th><td>{{ x.clinic ?? ('platform.db.all' | t) }}</td><td><code>{{ x.statement }}</code></td><td class="rc-num">{{ x.rows }}</td></tr>}</tbody></table></div><rc-pager [of]="changes" />}
          @else {<p class="rc-muted">{{ 'platform.db.noChanges' | t }}</p>}
        }
      </rc-tab-page>
    </rc-tabs>
    <rc-dialog [heading]="'platform.db.sure' | t: { n: trial()?.rows ?? 0 }">
      <form id="change-form" class="rc-stack" [formGroup]="proof" (ngSubmit)="change()" novalidate>
        <rc-alert kind="warning">{{ 'platform.db.sureText' | t }}</rc-alert>
        <pre>{{ form.controls.sql.value }}</pre>
        @if (trial()?.rows) {<rc-proof-fields [form]="proof" [state]="proving" />}
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'platform.cancel' | t }}</button>
      @if (trial()?.rows) {<button rcDialogActions type="submit" form="change-form" class="rc-btn rc-btn-danger" [disabled]="proving.busy()" [attr.aria-busy]="proving.busy()">{{ 'platform.db.change' | t }}</button>}
    </rc-dialog>
  `,
  styles: `
    p { margin: 0; } .rc-stats { margin-block-end: var(--rc-space-4); } p + .rc-table-wrap { margin-block-start: var(--rc-space-4); }
    .ask { display: grid; gap: var(--rc-space-4); align-items: start; } .ask > * { min-inline-size: 0; }
    .sql, code, pre { font-family: ui-monospace, Consolas, monospace; } code { overflow-wrap: anywhere; } pre { max-block-size: 8rem; margin: 0; overflow: auto; padding: var(--rc-space-3); border-radius: var(--rc-radius); background: var(--rc-surface-sunken); white-space: pre-wrap; }
    .tables h2 { margin-block-end: var(--rc-space-2); } summary { display: flex; align-items: center; justify-content: space-between; gap: var(--rc-space-2); min-block-size: var(--rc-target); cursor: pointer; overflow-wrap: anywhere; } details p { padding-block-end: var(--rc-space-3); color: var(--rc-text-muted); font-size: var(--rc-text-sm); }
    .wide td { max-inline-size: 24rem; overflow-wrap: anywhere; }
    @media (min-width: 1100px) { .ask { grid-template-columns: minmax(0, 1fr) 20rem; } .tables { max-block-size: 75dvh; overflow: auto; } }
  `,
})
export default class DatabasePage {
  private readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly size = size;
  protected readonly health = resource({ loader: () => this.api.databaseHealth() });
  protected readonly known = resource({ loader: () => this.api.sqlTables() });
  protected readonly tables = listPages(() => (this.health.hasValue() ? this.health.value().tables : []));
  protected readonly changes = listPages(() => (this.known.hasValue() ? this.known.value().changes : []));
  protected readonly result = signal<SqlRows | null>(null);
  protected readonly rows = listPages(computed(() => this.result()?.rows ?? []));
  protected readonly trial = signal<SqlTrial | null>(null);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly form = inject(FormBuilder).nonNullable.group({ clinicId: [''], sql: [''] });
  protected readonly state = new FormState(this.form);
  protected readonly proof = this.fb.group(proofControls(this.fb));
  protected readonly proving = new FormState(this.proof);
  protected readonly examples = [
    { label: 'platform.db.exampleClinics', sql: 'SELECT name, slug, status, created_at FROM tenants ORDER BY created_at DESC' },
    { label: 'platform.db.exampleUsers', sql: 'SELECT tenant_id, count(*) FROM users GROUP BY tenant_id ORDER BY 2 DESC' },
  ];
  protected columns = (t: SqlTables['tables'][number]) => t.columns.map((c) => c.name).join(', ');
  private readonly typed = () => { const { sql, clinicId } = this.form.getRawValue(); return { sql, clinicId: clinicId || null }; };

  protected async run(): Promise<void> {
    this.result.set(null);
    const answer = await this.state.submit(() => this.api.runSql(this.typed()));
    if (!answer) return;
    if (answer.kind === 'read') return this.result.set(answer.result);
    this.trial.set(answer.trial);
    this.proof.reset();
    this.proving.reset();
    this.dialog().open();
  }
  protected async change(): Promise<void> {
    const rows = this.trial()?.rows ?? 0;
    const done = await this.proving.submit(() => this.api.changeSql({ ...this.typed(), rows, ...proofOf(this.proof.getRawValue()) }));
    if (!done) return;
    this.dialog().close();
    this.proof.reset();
    this.toasts.success(this.i18n.t('platform.db.changed', { n: done.rows }));
    this.known.reload();
  }
}
