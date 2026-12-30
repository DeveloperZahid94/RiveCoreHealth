import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Announcement } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PlatformApi } from './platform-api';

/** A moment as a date-and-time field wants it, on this computer's clock. */
export const local = (at: Date) => new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** What every clinic sees above its pages, for example planned maintenance. */
@Component({
  selector: 'rc-news-page',
  imports: [Alert, DatePipe, Dialog, Field, Icon, InputDirective, LoadState, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'platform.news.title' | t }}</h1>@if (api.supports()) {<button type="button" class="rc-btn rc-btn-primary" (click)="edit(null)"><rc-icon name="plus" />{{ 'platform.news.add' | t }}</button>}</div>
    <rc-load-state [of]="news" />
    @if (news.hasValue()) {
      <div class="rc-stack">@for (n of news.value(); track n.id) {
        <article class="rc-card rc-stack"><div class="rc-row"><h2>{{ n.title }}</h2>@if (n.important) {<span class="rc-badge rc-badge-warning">{{ 'platform.news.important' | t }}</span>}@if (n.ownersOnly) {<span class="rc-badge">{{ 'platform.news.managers' | t }}</span>}
          <span class="rc-badge" [class.rc-badge-success]="now >= n.startsAt && now < n.endsAt">{{ (now < n.startsAt ? 'platform.news.later' : now < n.endsAt ? 'platform.news.shown' : 'platform.news.over') | t }}</span></div>
          <p>{{ n.body }}</p><p class="rc-muted">{{ n.startsAt | date: 'd MMM y, HH:mm' }} – {{ n.endsAt | date: 'd MMM y, HH:mm' }}</p>
          @if (api.supports()) {<div><button type="button" class="rc-btn" [attr.aria-label]="'platform.editLabel' | t: { name: n.title }" (click)="edit(n)">{{ 'platform.edit' | t }}</button></div>}</article>
      } @empty {<p class="rc-muted">{{ 'platform.news.none' | t }}</p>}</div>
    }
    <rc-dialog [heading]="(editing() ? 'platform.news.edit' : 'platform.news.add') | t">
      <form id="news-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="'platform.news.heading' | t" [error]="state.error('title')" [required]="true"><input rcInput maxlength="120" formControlName="title" autocomplete="off" /></rc-field>
        <rc-field [label]="'platform.news.body' | t" [error]="state.error('body')" [required]="true"><textarea rcInput rows="4" maxlength="1000" formControlName="body"></textarea></rc-field>
        <div class="rc-fields"><rc-field [label]="'platform.news.from' | t" [error]="state.error('startsAt')" [required]="true"><input rcInput type="datetime-local" formControlName="startsAt" /></rc-field>
          <rc-field [label]="'platform.news.to' | t" [hint]="'platform.news.toHint' | t" [error]="state.error('endsAt')" [required]="true"><input rcInput type="datetime-local" formControlName="endsAt" /></rc-field></div>
        <label class="rc-check"><input type="checkbox" formControlName="important" />{{ 'platform.news.important' | t }}</label>
        <label class="rc-check"><input type="checkbox" formControlName="ownersOnly" />{{ 'platform.news.managers' | t }}</label>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'platform.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="news-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'platform.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `h2, article p { margin: 0; } article p { white-space: pre-line; }`,
})
export default class NewsPage {
  protected readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly now = new Date().toISOString();
  protected readonly news = resource({ loader: async () => (await this.api.news()).map((n) => ({ ...n, startsAt: new Date(n.startsAt).toISOString(), endsAt: new Date(n.endsAt).toISOString() })) });
  protected readonly editing = signal<Announcement | null>(null);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly form = inject(NonNullableFormBuilder).group({ title: ['', [Validators.required, Validators.minLength(3)]], body: ['', [Validators.required, Validators.minLength(3)]], startsAt: ['', Validators.required], endsAt: ['', Validators.required], important: [false], ownersOnly: [false] });
  protected readonly state = new FormState(this.form);

  protected edit(n: Announcement | null): void {
    this.editing.set(n);
    const start = new Date();
    this.form.reset(n ? { ...n, startsAt: local(new Date(n.startsAt)), endsAt: local(new Date(n.endsAt)) } : { startsAt: local(start), endsAt: local(new Date(start.getTime() + 7 * 86_400_000)) });
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const { startsAt, endsAt, title, body, important, ownersOnly } = this.form.getRawValue(), n = this.editing();
    const saved = await this.state.submit(() => this.api.saveNews(n, { title, body, important, ownersOnly, startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() }));
    if (saved === undefined) return;
    this.dialog().close();
    this.toasts.success(this.i18n.t('platform.saved'));
    this.news.reload();
  }
}
