import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { type Review, REVIEW_STATUSES, type ReviewStatus } from '@rivecore/contracts';
import { Alert, Dialog, EmptyState, Field, InputDirective, LoadState, Pager, Stars } from '@rivecore/ui';
import { FormState, serverPages, TranslatePipe } from '@rivecore/web-core';
import { AdministrationApi } from '../administration-api';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { onLiveChange } from '../live';
import { injectNotices } from './shared';

const STATUS: Record<ReviewStatus, { label: string; badge: string }> = { waiting: { label: 'staff.reviews.waiting', badge: 'rc-badge-warning' }, published: { label: 'staff.reviews.published', badge: 'rc-badge-success' }, hidden: { label: 'staff.reviews.hidden', badge: '' } };

/** What patients wrote (docs 5.12). Nothing is on the website before somebody here allows it. */
@Component({
  selector: 'rc-reviews-page',
  imports: [Alert, DatePipe, Dialog, EmptyState, Field, InputDirective, LoadState, Pager, ReactiveFormsModule, RouterLink, Stars, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'staff.reviews.title' | t }}</h1>
    <div class="rc-stack">
      <p>{{ 'staff.reviews.text' | t }} <a routerLink="/settings/website">{{ 'staff.website.title' | t }}</a></p>
      <div class="rc-row" role="group" [attr.aria-label]="'staff.field.status' | t"><button type="button" class="rc-btn" [attr.aria-pressed]="!status()" (click)="status.set(null)">{{ 'staff.reviews.all' | t }}</button>
        @for (s of statuses; track s) {<button type="button" class="rc-btn" [attr.aria-pressed]="status() === s" (click)="status.set(s)">{{ look[s].label | t }}@if (s === 'waiting' && list.data.value()?.waiting; as n) { ({{ n }})}</button>}</div>
      <rc-load-state [of]="list.data" />
      @if (list.data.hasValue()) {
        <ul>@for (r of list.rows(); track r.id) {
          <li class="rc-card"><div class="rc-row"><rc-stars [value]="r.stars" /><span class="rc-badge" [class]="look[r.status].badge">{{ look[r.status].label | t }}</span></div>
            @if (r.comment) {<p class="words">{{ r.comment }}</p>} @else {<p class="rc-muted">{{ 'staff.reviews.noWords' | t }}</p>}
            <p class="rc-muted">{{ 'staff.reviews.by' | t: { name: r.patient, day: (r.visitDay | date: 'd MMM y') ?? '' } }}<br />{{ 'staff.reviews.shownAs' | t: { name: r.shownAs ?? ('staff.reviews.aPatient' | t) } }}</p>
            @if (r.reply) {<p class="reply">{{ r.reply }}</p>}
            @if (!store.readOnly()) {<div class="rc-row">
              @if (r.status !== 'published') {<button type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy()" (click)="open(r)">{{ 'staff.reviews.publish' | t }}</button>} @else {<button type="button" class="rc-btn" [disabled]="state.busy()" (click)="open(r)">{{ 'staff.reviews.answer' | t }}</button>}
              @if (r.status !== 'hidden') {<button type="button" class="rc-btn" [disabled]="state.busy()" (click)="hide(r)">{{ 'staff.reviews.hide' | t }}</button>}</div>}</li>
        } @empty {<li><rc-empty-state icon="user" [heading]="'staff.reviews.none' | t" [text]="'staff.reviews.noneText' | t" /></li>}</ul><rc-pager [of]="list" />
      }
    </div>
    <rc-dialog [heading]="'staff.reviews.publish' | t">
      @if (chosen(); as r) {
        <form id="review-form" class="rc-stack" [formGroup]="form" (ngSubmit)="publish(r)" novalidate>
          @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
          <div><rc-stars [value]="r.stars" /><p class="words">{{ r.comment }}</p></div>
          <rc-field [label]="'staff.reviews.reply' | t" [hint]="'staff.reviews.replyHint' | t" [error]="state.error('reply')"><textarea rcInput rows="3" maxlength="500" formControlName="reply"></textarea></rc-field>
        </form>
      }
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="review-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.reviews.publish' | t }}</button>
    </rc-dialog>
  `,
  styles: `ul { display: grid; gap: var(--rc-space-4); margin: 0; padding: 0; list-style: none; } p { margin: 0; } li { display: grid; gap: var(--rc-space-3); } .words { white-space: pre-line; overflow-wrap: anywhere; } .reply { padding-inline-start: var(--rc-space-4); border-inline-start: 3px solid var(--rc-brand); white-space: pre-line; overflow-wrap: anywhere; } [aria-pressed='true'] { border-color: var(--rc-brand); background: var(--rc-brand-soft); color: var(--rc-brand-strong); }`,
})
export default class ReviewsPage {
  private readonly api = inject(AdministrationApi);
  private readonly notices = injectNotices();
  protected readonly store = inject(ClinicStore);
  protected readonly statuses = REVIEW_STATUSES;
  protected readonly look = STATUS;
  protected readonly status = signal<ReviewStatus | null>(null);
  protected readonly list = serverPages({ params: () => ({ status: this.status() }), load: (p, at) => this.api.reviews(p.status, at.offset) });
  protected readonly chosen = signal<Review | null>(null);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly form = inject(NonNullableFormBuilder).group({ reply: [''] });
  protected readonly state = new FormState(this.form);

  constructor() {
    onLiveChange(inject(BranchStore).id, ['review.changed'], () => this.list.data.reload());
  }
  protected open(r: Review): void {
    this.chosen.set(r);
    this.state.reset();
    this.form.reset({ reply: r.reply ?? '' });
    this.dialog().open();
  }
  protected async publish(r: Review): Promise<void> {
    if ((await this.state.submit(() => this.api.decideReview(r.id, { version: r.version, publish: true, reply: this.form.getRawValue().reply }))) === undefined) return;
    this.dialog().close();
    this.done();
  }
  protected async hide(r: Review): Promise<void> {
    await this.api.decideReview(r.id, { version: r.version, publish: false, reply: r.reply }).then(() => this.done(), (e) => { this.notices.failed(e); this.list.data.reload(); });
  }
  private done(): void {
    this.notices.saved();
    this.list.data.reload();
  }
}
