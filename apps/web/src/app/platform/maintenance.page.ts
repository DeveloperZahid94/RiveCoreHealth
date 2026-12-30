import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, inject, resource } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { ServiceStop } from '@rivecore/contracts';
import { Alert, Field, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { local } from './news.page';
import { PlatformApi } from './platform-api';

/** Closes the software for a while, now or at a planned time (docs 9.6). The console stays open. */
@Component({
  selector: 'rc-maintenance-page',
  imports: [Alert, DatePipe, Field, InputDirective, LoadState, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'platform.stop.title' | t }}</h1></div>
    <rc-load-state [of]="stop" />
    @if (stop.hasValue()) {
      @let s = stop.value();
      <div class="rc-stack">
        @if (!s.startsAt) {<rc-alert kind="success">{{ 'platform.stop.open' | t }}</rc-alert>}
        @else if (s.on) {<rc-alert kind="warning">{{ 'platform.stop.now' | t: { from: (s.startsAt | date: 'd MMM y, HH:mm') ?? '' } }}</rc-alert>}
        @else {<rc-alert kind="info">{{ 'platform.stop.planned' | t: { from: (s.startsAt | date: 'd MMM y, HH:mm') ?? '' } }}</rc-alert>}
        <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save(s)" novalidate>
          <p>{{ 'platform.stop.text' | t }}</p>
          @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
          <rc-field [label]="'platform.stop.message' | t" [hint]="'platform.stop.messageHint' | t" [error]="state.error('message')" [required]="true"><textarea rcInput rows="3" maxlength="500" formControlName="message"></textarea></rc-field>
          <div class="rc-fields"><rc-field [label]="'platform.stop.from' | t" [hint]="'platform.stop.fromHint' | t"><input rcInput type="datetime-local" formControlName="startsAt" /></rc-field>
            <rc-field [label]="'platform.stop.until' | t" [hint]="'platform.stop.untilHint' | t"><input rcInput type="datetime-local" formControlName="until" /></rc-field></div>
          <label class="rc-check"><input type="checkbox" formControlName="patients" />{{ 'platform.stop.patients' | t }}</label>
          <div class="rc-row"><button class="rc-btn rc-btn-danger" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ (s.startsAt ? 'platform.stop.change' : 'platform.stop.start') | t }}</button>
            @if (s.startsAt) {<button type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy()" (click)="end(s)">{{ (s.on ? 'platform.stop.end' : 'platform.stop.cancel') | t }}</button>}</div>
        </form>
        <p class="rc-muted">{{ 'platform.stop.news' | t }} <a routerLink="/platform/news">{{ 'platform.news.title' | t }}</a></p>
      </div>
    }
  `,
  styles: `p { margin: 0; }`,
})
export default class MaintenancePage {
  private readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly stop = resource({ loader: () => this.api.serviceStop() });
  protected readonly form = inject(NonNullableFormBuilder).group({ message: ['', [Validators.required, Validators.minLength(3)]], startsAt: [''], until: [''], patients: [false] });
  protected readonly state = new FormState(this.form);

  constructor() {
    effect(() => {
      if (!this.stop.hasValue()) return;
      const s = this.stop.value(), at = (x: string | null) => (x ? local(new Date(x)) : '');
      this.form.reset({ message: s.message || this.i18n.t('platform.stop.usual'), startsAt: at(s.startsAt), until: at(s.until), patients: s.patients });
    });
  }
  protected async save(s: ServiceStop): Promise<void> {
    const { message, startsAt, until, patients } = this.form.getRawValue(), at = (x: string) => (x ? new Date(x).toISOString() : null);
    await this.send(() => this.api.setServiceStop({ version: s.version, stop: { message, startsAt: at(startsAt) ?? new Date().toISOString(), until: at(until), patients } }));
  }
  protected end = (s: ServiceStop) => this.send(() => this.api.setServiceStop({ version: s.version, stop: null }));
  private async send(work: () => Promise<unknown>): Promise<void> {
    if ((await this.state.submit(work)) === undefined) return;
    this.toasts.success(this.i18n.t('platform.saved'));
    this.stop.reload();
  }
}
