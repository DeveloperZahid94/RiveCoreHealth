import { ChangeDetectionStrategy, Component, inject, input, linkedSignal, output } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { PortalAppointment, ReviewStatus } from '@rivecore/contracts';
import { Alert, Field, InputDirective, Stars } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { PortalApi } from './portal-api';

const SAYS: Record<ReviewStatus, string> = { waiting: 'portal.review.waiting', published: 'portal.review.published', hidden: 'portal.review.hidden' };

/** Under a past visit: the patient's review of it (PP-14). */
@Component({
  selector: 'rc-visit-review',
  imports: [Alert, Field, InputDirective, ReactiveFormsModule, Stars, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="rc-stack" aria-labelledby="review"><h2 id="review">{{ 'portal.review.title' | t }}</h2>
      @if (!editing()) {
        @if (visit().review; as r) {<rc-stars [value]="r.stars" />@if (r.comment) {<p class="words">{{ r.comment }}</p>}<p class="rc-muted" role="status">{{ says[r.status] | t }}</p>@if (r.reply) {<p class="words"><strong>{{ 'portal.review.reply' | t }}</strong><br />{{ r.reply }}</p>}
          @if (visit().canReview) {<div><button type="button" class="rc-btn" (click)="change()">{{ 'portal.review.change' | t }}</button></div>}}
      } @else {
        <form class="rc-stack" [formGroup]="form" (ngSubmit)="send()" novalidate>
          @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
          <fieldset><legend>{{ 'portal.review.stars' | t }}</legend><div class="stars">@for (n of [1, 2, 3, 4, 5]; track n) {
            <label [class.on]="n <= form.controls.stars.value"><input type="radio" class="rc-spoken" formControlName="stars" [value]="n" /><span class="rc-spoken">{{ (n === 1 ? 'portal.review.one' : 'portal.review.n') | t: { n } }}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.700 5.800 6.300.8-4.600 4.400 1.200 6.200L12 17.200l-5.600 3 1.200-6.200L3 9.600l6.300-.8Z" /></svg></label>}</div>
            @if (state.error('stars')) {<p class="missing" role="alert">{{ 'portal.review.pick' | t }}</p>}</fieldset>
          <rc-field [label]="'portal.review.words' | t" [hint]="'portal.review.wordsHint' | t" [error]="state.error('comment')"><textarea rcInput rows="3" maxlength="1000" formControlName="comment"></textarea></rc-field>
          <label class="rc-check"><input type="checkbox" formControlName="showName" />{{ 'portal.review.name' | t }}</label>
          <p class="rc-muted">{{ 'portal.review.rules' | t }}</p>
          <div><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'portal.review.send' | t }}</button></div>
        </form>
      }
    </section>
  `,
  styles: `
    section { padding-block-start: var(--rc-space-4); border-block-start: 1px solid var(--rc-border); } p { margin: 0; } .words { white-space: pre-line; overflow-wrap: anywhere; } fieldset { margin: 0; padding: 0; border: 0; } legend { padding: 0; font-weight: 600; }
    .stars { display: flex; } label:has(svg) { position: relative; display: grid; place-items: center; inline-size: var(--rc-target); block-size: var(--rc-target); border-radius: var(--rc-radius); color: var(--rc-star); cursor: pointer; } label:focus-within:has(svg) { outline: 3px solid var(--rc-brand); } svg { inline-size: 1.9rem; block-size: 1.9rem; fill: none; stroke: currentcolor; stroke-width: 1.5; stroke-linejoin: round; } .on svg { fill: currentcolor; } .missing { color: var(--rc-danger); font-size: var(--rc-text-sm); }
  `,
})
export class VisitReview {
  readonly visit = input.required<PortalAppointment>();
  readonly saved = output();
  private readonly api = inject(PortalApi);
  protected readonly says = SAYS;
  /** The form is open at once as long as there is no review. */
  protected readonly editing = linkedSignal(() => !this.visit().review);
  protected readonly form = inject(NonNullableFormBuilder).group({ stars: [0, Validators.min(1)], comment: [''], showName: [false] });
  protected readonly state = new FormState(this.form);

  protected change(): void {
    const r = this.visit().review;
    if (r) this.form.reset({ stars: r.stars, comment: r.comment ?? '', showName: r.showName });
    this.editing.set(true);
  }
  protected async send(): Promise<void> {
    if ((await this.state.submit(() => this.api.review(this.visit().id, this.form.getRawValue()))) === undefined) return;
    this.editing.set(false);
    this.saved.emit();
  }
}
