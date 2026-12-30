import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { type ConsentKind, HEALTH_KINDS, type HealthItem, type HealthKind, SEVERITIES, type Severity, type TimelineEntry } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager } from '@rivecore/ui';
import { FormState, I18n, listPages, TranslatePipe } from '@rivecore/web-core';
import { injectSaved, orNull } from '../forms';
import { PatientApi } from '../patient-api';
import { PortalBox } from './portal-box';
import { CONSENT_LABEL, HEALTH_LABEL, SEVERITY_LABEL } from './patient-text';
import { PatientStore } from './patient.store';

/** What to write in the second field: it means something else for each kind. */
const DETAIL: Record<HealthKind, string> = {
  allergy: 'staff.health.reaction', alert: 'staff.health.note', condition: 'staff.health.since', medication: 'staff.health.dose', surgery: 'staff.health.when', family: 'staff.health.who', social: 'staff.health.note',
};
const EVENT: Record<TimelineEntry['kind'], string> = {
  registered: 'staff.timeline.registered', document: 'staff.timeline.document', consent_given: 'staff.timeline.consentGiven', consent_withdrawn: 'staff.timeline.consentWithdrawn', merged: 'staff.timeline.merged', visit: 'staff.timeline.visit', prescription: 'staff.timeline.prescription', invoice: 'staff.timeline.invoice',
};

@Component({
  selector: 'rc-patient-overview',
  imports: [Alert, DatePipe, Dialog, Field, Icon, InputDirective, LoadState, Pager, PortalBox, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.patient(); as p) {
      <div class="columns">
        <section class="rc-card rc-stack" aria-labelledby="o-health">
          <h2 id="o-health">{{ (p.clinical ? 'staff.health.title' : 'staff.health.titleShort') | t }}</h2>
          <div class="groups">
          @for (g of groups(); track g.kind) {
            <div class="group" [class.none]="!g.items.length">
              <h3>{{ label[g.kind] | t }}</h3>
              @if (g.mayAdd) {<button type="button" class="rc-btn rc-btn-quiet" [attr.aria-label]="'staff.health.addLabel' | t: { kind: (label[g.kind] | t) }" (click)="edit(g.kind, null)"><rc-icon name="plus" />{{ 'staff.add' | t }}</button>}
              <ul>
                @for (h of g.items; track h.id) {
                  <li [class.ended]="h.ended">
                    <span><strong>{{ h.name }}</strong>@if (h.detail) {<span class="rc-muted"> {{ h.detail }}</span>}</span>
                    @if (h.severity && h.severity !== 'unknown') {<span class="rc-badge" [class.rc-badge-danger]="h.severity === 'severe'">{{ severityLabel[h.severity] | t }}</span>}
                    @if (h.ended) {<span class="rc-badge">{{ 'staff.health.ended' | t }}</span>}
                    @if (g.mayAdd && (p.clinical || g.kind === 'alert')) {<button type="button" class="rc-btn rc-btn-quiet" [attr.aria-label]="'staff.editLabel' | t: { name: h.name }" (click)="edit(g.kind, h)">{{ 'staff.edit' | t }}</button>}
                  </li>
                } @empty {<li class="rc-muted">{{ (g.kind === 'allergy' && p.noKnownAllergies ? 'staff.patient.noAllergies' : 'staff.health.nothing') | t }}</li>}
              </ul>
              @if (g.kind === 'allergy' && g.mayAdd && noneActive()) {
                <label class="rc-check"><input type="checkbox" [checked]="p.noKnownAllergies" (change)="none(p.id, $any($event.target).checked)" />{{ 'staff.health.askedNone' | t }}</label>
              }
            </div>
          }
          </div>
        </section>
        <div class="rc-stack side">
          @if (p.contacts.length) {
            <section class="rc-card rc-stack" aria-labelledby="o-contacts">
              <h2 id="o-contacts">{{ 'staff.contacts.title' | t }}</h2>
              @for (c of p.contacts; track $index) {<p><strong>{{ c.fullName }}</strong>&ngsp;<span class="rc-muted">{{ c.relation }}</span>@if (c.guardian) {&ngsp;<span class="rc-badge">{{ 'staff.contacts.guardian' | t }}</span>}<br />{{ c.phone }}</p>}
            </section>
          }
          @if (store.online() && !p.mergedInto) {<rc-portal-box [patientId]="p.id" />}
          <section class="rc-card rc-stack" aria-labelledby="o-time">
            <h2 id="o-time">{{ 'staff.timeline.title' | t }}</h2>
            <rc-load-state [of]="timeline" />
            @if (timeline.hasValue()) {
              <ol>@for (e of events.rows(); track $index) {<li><strong>{{ event(e) }}</strong><br /><span class="rc-muted">{{ e.at | date: 'd MMM y, HH:mm' }}@if (e.by) {, {{ e.by }}}</span></li>}</ol><rc-pager [of]="events" />
            }
          </section>
        </div>
      </div>
    }
    <rc-dialog [heading]="(item()?.name ?? '') || ('staff.health.addLabel' | t: { kind: (label[kind()] | t) })">
      <form id="health-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="(kind() === 'allergy' ? 'staff.health.allergicTo' : 'staff.health.what') | t" [error]="state.error('name')" [required]="true"><input rcInput formControlName="name" maxlength="200" autocomplete="off" /></rc-field>
        <rc-field [label]="detail[kind()] | t" [error]="state.error('detail')"><input rcInput formControlName="detail" maxlength="500" autocomplete="off" /></rc-field>
        @if (kind() === 'allergy') {
          <rc-field [label]="'staff.health.severity' | t"><select rcInput formControlName="severity">@for (s of severities; track s) {<option [value]="s">{{ severityLabel[s] | t }}</option>}</select></rc-field>
        }
        @if (item()) {<label class="rc-check"><input type="checkbox" formControlName="ended" />{{ 'staff.health.noLonger' | t }}</label>}
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="health-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `
    .columns { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); align-items: start; gap: var(--rc-space-4); }
    .group { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; align-content: start; padding: var(--rc-space-2) var(--rc-space-4) var(--rc-space-3); border: 1px solid var(--rc-border); border-radius: var(--rc-radius); }
    .groups { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: var(--rc-space-3); }
    .group.none { background: var(--rc-surface); } .none ul li { min-block-size: 0; }
    h3 { font-size: var(--rc-text-md); min-block-size: var(--rc-target); align-content: center; }
    ul, ol, .group label { grid-column: 1 / -1; margin: 0; }
    ul, ol { padding: 0; list-style: none; }
    /* The history as a line with dots. */
    ol { display: grid; } ol li { position: relative; padding: 0 0 var(--rc-space-4) var(--rc-space-6); border-inline-start: 2px solid var(--rc-border); margin-inline-start: 6px; } ol li:last-child { padding-block-end: 0; border-color: transparent; }
    ol li::before { content: ''; position: absolute; inset-block-start: 0.35em; inset-inline-start: -7px; box-sizing: border-box; inline-size: 12px; block-size: 12px; border: 3px solid var(--rc-brand); border-radius: 50%; background: var(--rc-surface-raised); }
    ul li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-2); min-block-size: var(--rc-target); overflow-wrap: anywhere; }
    ul li button { margin-inline-start: auto; }
    .ended strong { text-decoration: line-through; }
    @media (max-width: 900px) { .columns { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export default class OverviewPage {
  protected readonly store = inject(PatientStore);
  private readonly api = inject(PatientApi);
  private readonly i18n = inject(I18n);
  private readonly notices = injectSaved();
  protected readonly label = HEALTH_LABEL;
  protected readonly severityLabel = SEVERITY_LABEL;
  protected readonly severities = SEVERITIES;
  protected readonly detail = DETAIL;
  protected readonly timeline = resource({ params: () => this.store.patient() ?? undefined, loader: ({ params }) => this.api.timeline(params.id) });
  protected readonly events = listPages(() => (this.timeline.hasValue() ? this.timeline.value() : []));
  protected readonly groups = computed(() => {
    const p = this.store.patient();
    return HEALTH_KINDS.filter((k) => p?.clinical || k === 'allergy' || k === 'alert').map((kind) => ({
      kind, items: p?.health.filter((h) => h.kind === kind) ?? [], mayAdd: kind === 'alert' ? this.store.manages() : this.store.records(),
    }));
  });
  protected readonly noneActive = computed(() => !this.store.patient()?.health.some((h) => h.kind === 'allergy' && !h.ended));

  protected event(e: TimelineEntry): string {
    const title = e.kind.startsWith('consent') ? this.i18n.t(CONSENT_LABEL[e.title as ConsentKind]) : (e.title ?? '');
    return this.i18n.t(e.kind === 'visit' && !title ? 'staff.timeline.visitOnly' : EVENT[e.kind], { title });
  }

  protected readonly dialog = viewChild.required(Dialog);
  protected readonly kind = signal<HealthKind>('allergy');
  protected readonly item = signal<HealthItem | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({ name: ['', Validators.required], detail: [''], severity: ['unknown' as Severity], ended: [false] });
  protected readonly state = new FormState(this.form);

  protected edit(kind: HealthKind, item: HealthItem | null): void {
    this.kind.set(kind);
    this.item.set(item);
    this.form.reset(item ? { name: item.name, detail: item.detail ?? '', severity: item.severity ?? 'unknown', ended: item.ended } : undefined);
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const id = this.store.id(), item = this.item(), kind = this.kind();
    const { ended, ...v } = this.form.getRawValue();
    const data = { name: v.name, detail: orNull(v.detail), severity: kind === 'allergy' ? v.severity : null };
    if (!(await this.state.submit(() => (item ? this.api.saveHealth(id, item.id, { ...data, version: item.version, ended }) : this.api.addHealth(id, { ...data, kind }))))) return;
    this.dialog().close();
    this.notices.saved();
    this.store.data.reload();
  }
  protected async none(id: string, none: boolean): Promise<void> {
    await this.api.noKnownAllergies(id, none).then(this.notices.saved, this.notices.failed);
    this.store.data.reload();
  }
}
