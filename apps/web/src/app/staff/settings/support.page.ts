import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import type { Settings, SupportRequest } from '@rivecore/contracts';
import { Alert, LoadState } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { AdministrationApi } from '../administration-api';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { injectNotices } from './shared';

const STATUS: Record<SupportRequest['status'], { label: string; badge: string }> = {
  asked: { label: 'staff.support.asked', badge: 'rc-badge-warning' }, given: { label: 'staff.support.given', badge: 'rc-badge-info' }, refused: { label: 'staff.support.refused', badge: '' }, ended: { label: 'staff.support.ended', badge: '' },
};

/** Who at RiveCoreHealth may look into this clinic, and when (docs 6.6). Nobody can without an answer here. */
@Component({
  selector: 'rc-support-page',
  imports: [Alert, DatePipe, LoadState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'staff.support.title' | t }}</h1>
    <div class="rc-stack">
      <p>{{ 'staff.support.text' | t }}</p>
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      <rc-load-state [of]="requests" />
      @if (requests.hasValue()) {
        @for (r of requests.value(); track r.id) {
          <article class="rc-card rc-stack">
            <div class="rc-row"><strong>{{ r.admin }}</strong><span class="rc-badge" [class]="status[r.status].badge">{{ status[r.status].label | t }}</span><span class="rc-muted">{{ r.createdAt | date: 'd MMM y, HH:mm' }}</span></div>
            <p>{{ r.reason }}</p>
            <p class="rc-muted">{{ (r.scope === 'person' ? 'staff.support.person' : r.scope === 'records' ? 'staff.support.records' : 'staff.support.setup') | t: { name: r.viewAs ?? '' } }} {{ 'staff.support.minutes' | t: { n: r.minutes } }}
              @if (r.status === 'given') {{{ 'staff.support.until' | t: { time: (r.expiresAt | date: 'HH:mm') ?? '' } }}}
              @if (r.answeredBy) {{{ 'staff.support.answeredBy' | t: { name: r.answeredBy } }}}</p>
            @if (clinic.isOwner()) {
              @if (r.status === 'asked') {<div class="rc-row"><button type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy()" (click)="answer(r, 'give')">{{ 'staff.support.give' | t }}</button>
                <button type="button" class="rc-btn" [disabled]="state.busy()" (click)="answer(r, 'refuse')">{{ 'staff.support.refuse' | t }}</button></div>}
              @if (r.status === 'given') {<div><button type="button" class="rc-btn rc-btn-danger" [disabled]="state.busy()" (click)="answer(r, 'end')">{{ 'staff.support.end' | t }}</button></div>}
            }
          </article>
        } @empty {<p class="rc-muted">{{ 'staff.support.none' | t }}</p>}
      }
      @if (settings.hasValue()) {
        @let s = settings.value();
        <fieldset class="rc-card rc-group" [disabled]="saving.busy() || clinic.readOnly() || !clinic.isOwner()"><legend>{{ 'staff.support.who' | t }}</legend>
          @if (saving.summary()) {<rc-alert [requestId]="saving.requestId()">{{ saving.summary() }}</rc-alert>}
          <label class="rc-check"><input type="radio" name="by" [checked]="s.security.supportBy === 'owner'" (change)="decide(s, 'owner')" />{{ 'staff.support.byOwner' | t }}</label>
          <label class="rc-check"><input type="radio" name="by" [checked]="s.security.supportBy === 'platform'" (change)="decide(s, 'platform')" />{{ 'staff.support.byPlatform' | t }}</label></fieldset>
      }
    </div>
  `,
  styles: `p { margin: 0; }`,
})
export default class SupportPage {
  private readonly api = inject(AdministrationApi);
  private readonly settingsApi = inject(ClinicApi);
  private readonly notices = injectNotices();
  protected readonly clinic = inject(ClinicStore);
  protected readonly status = STATUS;
  protected readonly requests = resource({ loader: () => this.api.support() });
  protected readonly settings = resource({ loader: () => this.settingsApi.settings() });
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly saving = new FormState(inject(FormBuilder).group({}));

  protected async answer(r: SupportRequest, answer: 'give' | 'refuse' | 'end'): Promise<void> {
    if ((await this.state.submit(() => this.api.answerSupport(r.id, answer))) !== undefined) this.notices.saved();
    this.requests.reload();
  }
  protected async decide(s: Settings, supportBy: Settings['security']['supportBy']): Promise<void> {
    if (await this.saving.submit(() => this.settingsApi.saveSettings('security', s.version, { ...s.security, supportBy }))) this.notices.saved();
    this.settings.reload();
  }
}
