import { ChangeDetectionStrategy, Component, computed, inject, resource, signal, viewChild } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { PortalAppointment } from '@rivecore/contracts';
import { Alert, Dialog, EmptyState, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PortalApi } from './portal-api';
import { DayPipe, otherZone, visitLabel } from './portal-text';
import { PortalStore } from './portal.store';
import { VisitTools } from './visit-tools';

/** All visits of the account's people (PP-5). */
@Component({
  selector: 'rc-portal-visits-page',
  imports: [Alert, DayPipe, Dialog, EmptyState, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, RouterLink, TranslatePipe, VisitTools],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'portal.nav.visits' | t }}</h1>
      @if (store.clinic()?.booking) {<a class="rc-btn rc-btn-primary" [routerLink]="store.base() + '/book'"><rc-icon name="plus" />{{ 'portal.book' | t }}</a>}</div>
    <rc-load-state [of]="visits" />
    @if (visits.hasValue()) {
      <section class="rc-stack" [attr.aria-label]="'portal.visits.next' | t">
        @for (v of coming(); track v.id) {
          @let label = labelOf(v); @let zone = zoneOf(v.timezone);
          <article class="rc-card rc-stack">
            <div class="top"><h2>{{ v.day | day }}, {{ v.from }}</h2><span class="rc-badge" [class]="label.badge"><rc-icon [name]="label.icon" />{{ label.label | t }}</span></div>
            <p><strong>{{ v.patient }}</strong><br />{{ v.service }}, {{ v.practitioner }}<br />{{ v.branch }}@if (v.address) {<br /><span class="lines">{{ v.address }}</span>}</p>
            @if (zone) {<p class="rc-muted">{{ 'portal.when.zone' | t: { zone } }}</p>}
            <rc-visit-tools [visit]="v" />
            @if (v.canMove || v.canCancel) {
              <div class="rc-row">
                @if (v.canMove) {<a class="rc-btn" [routerLink]="store.base() + '/visits/' + v.id + '/move'">{{ 'portal.visits.move' | t }}</a>}
                @if (v.canCancel) {<button type="button" class="rc-btn rc-btn-danger" (click)="ask(v)">{{ 'portal.visits.cancel' | t }}</button>}
              </div>
            } @else {<p class="rc-muted">{{ 'portal.visits.late' | t: { n: store.clinic()?.cancelHours ?? 0 } }}</p>}
          </article>
        } @empty {<rc-empty-state icon="calendar" [heading]="'portal.visits.none' | t" [text]="'portal.visits.noneText' | t" />}
      </section>
      @if (past().length) {
        <section class="rc-card before" aria-labelledby="past"><h2 id="past">{{ 'portal.visits.past' | t }}</h2>
          <ul>@for (v of past(); track v.id) {<li><span>{{ v.day | day: 'short' }}, {{ v.from }}<br /><strong>{{ v.service }}</strong>, {{ v.patient }}</span><span class="rc-badge">{{ labelOf(v).label | t }}</span></li>}</ul></section>
      }
    }
    <rc-dialog #dialog [heading]="'portal.cancel.title' | t">
      @if (leaving(); as v) {
        <form id="cancel-visit" class="rc-stack" [formGroup]="form" (ngSubmit)="cancel(v)" novalidate>
          @if (state.summary()) {<rc-alert>{{ state.summary() }}</rc-alert>}
          <p>{{ v.service }}, {{ v.patient }}<br /><strong>{{ v.day | day }}, {{ v.from }}</strong></p>
          <rc-field [label]="'portal.cancel.reason' | t"><input rcInput type="text" maxlength="200" formControlName="reason" /></rc-field>
        </form>
      }
      <ng-container rcDialogActions><button type="button" class="rc-btn" (click)="dialog.close()">{{ 'portal.cancel.keep' | t }}</button>
        <button form="cancel-visit" class="rc-btn rc-btn-danger" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'portal.cancel.confirm' | t }}</button></ng-container>
    </rc-dialog>
  `,
  styles: `
    .top { display: flex; flex-wrap: wrap; align-items: start; justify-content: space-between; gap: var(--rc-space-2); } .lines { white-space: pre-line; } .before { margin-block-start: var(--rc-space-6); }
    ul { margin: 0; padding: 0; list-style: none; } li { display: flex; align-items: center; justify-content: space-between; gap: var(--rc-space-3); padding-block: var(--rc-space-3); } li + li { border-block-start: 1px solid var(--rc-border); }
    @media (max-width: 600px) { .rc-card { padding: var(--rc-space-4); } }
  `,
})
export default class VisitsPage {
  protected readonly store = inject(PortalStore);
  private readonly api = inject(PortalApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly visits = resource({ loader: () => this.api.visits() });
  private readonly all = computed(() => (this.visits.hasValue() ? this.visits.value() : []));
  protected readonly coming = computed(() => this.all().filter((v) => v.upcoming).sort((a, b) => a.startsAt.localeCompare(b.startsAt)));
  protected readonly past = computed(() => this.all().filter((v) => !v.upcoming).sort((a, b) => b.startsAt.localeCompare(a.startsAt)));
  protected readonly labelOf = visitLabel;
  protected readonly zoneOf = otherZone;

  private readonly dialog = viewChild.required<Dialog>('dialog');
  protected readonly leaving = signal<PortalAppointment | null>(null);
  protected readonly form = new FormGroup({ reason: new FormControl('', { nonNullable: true }) });
  protected readonly state = new FormState(this.form);
  protected ask(v: PortalAppointment): void {
    this.form.reset();
    this.state.reset();
    this.leaving.set(v);
    this.dialog().open();
  }
  protected async cancel(v: PortalAppointment): Promise<void> {
    if (!(await this.state.submit(() => this.api.cancel(v.id, this.form.getRawValue().reason)))) return;
    this.dialog().close();
    this.toasts.success(this.i18n.t('portal.cancel.done'));
    this.visits.reload();
  }
}
