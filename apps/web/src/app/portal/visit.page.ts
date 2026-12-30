import { ChangeDetectionStrategy, Component, computed, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EmptyState, Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { CancelVisit } from './cancel-visit';
import { PortalFiles } from './files';
import { PortalApi } from './portal-api';
import { DayPipe, otherZone, visitLabel } from './portal-text';
import { PortalStore } from './portal.store';
import { Unlock } from './unlock';
import { VisitReview } from './visit-review';
import { VisitTools } from './visit-tools';

/** One visit: when, with whom, and what the clinic gave the patient there (PP-12). */
@Component({
  selector: 'rc-portal-visit-page',
  imports: [CancelVisit, DayPipe, EmptyState, Icon, LoadState, PortalFiles, RouterLink, TranslatePipe, Unlock, VisitReview, VisitTools],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="back" [routerLink]="store.base() + '/visits'"><rc-icon name="back" />{{ 'portal.nav.visits' | t }}</a>
    <rc-load-state [of]="visits" />
    @if (visit(); as v) {
      @let label = labelOf(v); @let zone = zoneOf(v.timezone);
      <h1>{{ v.service }}</h1><p class="when">{{ v.day | day }}, {{ v.from }}</p>
      <div class="two">
        <section class="rc-card rc-stack" aria-labelledby="files"><h2 id="files">{{ 'portal.visit.files' | t }}</h2>
          @if (person()) {
            <rc-unlock #unlock [of]="records" [quiet]="true" />
            @if (records.hasValue()) {
              @if (rx().length + docs().length) {<rc-portal-files [hidden]="unlock.needed()" [prescriptions]="rx()" [documents]="docs()" [unlock]="unlock" />}
              @else {<p class="rc-muted">{{ (v.upcoming ? 'portal.visit.filesLater' : 'portal.visit.noFiles') | t }}</p>}
            }
          } @else if (me.hasValue()) {<p class="rc-muted">{{ 'portal.records.unverifiedText' | t }}</p>}
          @if (v.canReview || v.review) {<rc-visit-review [visit]="v" (saved)="visits.reload()" />}
        </section>
        <section class="rc-card rc-stack" aria-labelledby="about"><h2 id="about">{{ 'portal.visit.about' | t }}</h2>
          <p><span class="rc-badge" [class]="label.badge"><rc-icon [name]="label.icon" />{{ label.label | t }}</span></p>
          <dl><dt>{{ 'portal.confirm.for' | t }}</dt><dd>{{ v.patient }}</dd><dt>{{ 'portal.what.with' | t }}</dt><dd>{{ v.practitioner }}</dd><dt>{{ 'portal.confirm.where' | t }}</dt><dd>{{ v.branch }}@if (v.address) {<br /><span class="lines">{{ v.address }}</span>}</dd></dl>
          @if (zone) {<p class="rc-muted">{{ 'portal.when.zone' | t: { zone } }}</p>}
          @if (v.upcoming) {
            <rc-visit-tools [visit]="v" />
            @if (v.canMove || v.canCancel) {<div class="rc-row change">@if (v.canMove) {<a class="rc-btn" [routerLink]="store.base() + '/visits/' + v.id + '/move'">{{ 'portal.visits.move' | t }}</a>}
              @if (v.canCancel) {<button type="button" class="rc-btn rc-btn-danger" (click)="leaving.ask(v)">{{ 'portal.visits.cancel' | t }}</button>}</div>}
            @else {<p class="rc-muted">{{ 'portal.visits.late' | t: { n: store.clinic()?.cancelHours ?? 0 } }}</p>}
          } @else if (again()) {<div><a class="rc-btn rc-btn-primary" [routerLink]="store.base() + '/book'" [queryParams]="{ service: v.serviceId }">{{ 'portal.visit.again' | t }}</a></div>}
        </section>
      </div>
    } @else if (visits.hasValue()) {<rc-empty-state icon="calendar" [heading]="'portal.visit.gone' | t" [text]="'portal.visit.goneText' | t" />}
    <rc-cancel-visit #leaving (done)="visits.reload()" />
  `,
  styles: `
    .back { display: inline-flex; align-items: center; gap: var(--rc-space-2); min-block-size: var(--rc-target); color: var(--rc-brand-strong); font-weight: 600; text-decoration: none; } h1 { font-size: clamp(1.75rem, 1.3rem + 1.6vw, 2.5rem); font-weight: 300; letter-spacing: -0.02em; } .when { margin-block: var(--rc-space-2) var(--rc-space-6); color: var(--rc-text-muted); }
    .two { display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr); align-items: start; gap: var(--rc-space-6); } .rc-card { box-shadow: var(--rc-shadow-1); }
    dl { display: grid; gap: var(--rc-space-1); margin: 0; } dt { color: var(--rc-text-muted); font-size: var(--rc-text-sm); } dd { margin: 0 0 var(--rc-space-3); font-weight: 600; } .lines { white-space: pre-line; font-weight: 400; } .change { padding-block-start: var(--rc-space-4); border-block-start: 1px solid var(--rc-border); }
    @media (max-width: 860px) { .two { grid-template-columns: minmax(0, 1fr); gap: var(--rc-space-4); } } @media (max-width: 600px) { .rc-card { padding: var(--rc-space-4); } }
  `,
})
export default class VisitPage {
  readonly id = input.required<string>();
  protected readonly store = inject(PortalStore);
  private readonly api = inject(PortalApi);
  protected readonly labelOf = visitLabel;
  protected readonly zoneOf = otherZone;
  protected readonly visits = resource({ loader: () => this.api.visits() });
  protected readonly visit = computed(() => (this.visits.hasValue() ? this.visits.value().find((v) => v.id === this.id()) : undefined));
  protected readonly me = resource({ loader: () => this.api.me() });
  /** Whose records they are, once the clinic has opened them. */
  protected readonly person = computed(() => (this.me.hasValue() ? this.me.value().people.find((p) => p.patientId === this.visit()?.patientId && p.verified && !p.closed)?.patientId : undefined));
  protected readonly records = resource({ params: () => this.person(), loader: ({ params }) => this.api.records(params) });
  protected readonly rx = computed(() => (this.records.hasValue() ? this.records.value().prescriptions.filter((r) => r.appointmentId === this.id()) : []));
  protected readonly docs = computed(() => (this.records.hasValue() ? this.records.value().documents.filter((d) => d.appointmentId === this.id()) : []));
  /** The same service can still be booked online. */
  protected readonly again = computed(() => !!this.store.clinic()?.booking && !!this.store.clinic()?.services.some((s) => s.id === this.visit()?.serviceId));
}
