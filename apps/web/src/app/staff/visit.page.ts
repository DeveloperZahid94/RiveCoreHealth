import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { API_BASE, type Visit } from '@rivecore/contracts';
import { Alert, Icon, LoadState } from '@rivecore/ui';
import { ApiError, FormState, TranslatePipe } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';
import { DayPipe } from './appointment-text';

/** Behind "I will come" in a reminder. Opening the page confirms nothing: mail programs open links by themselves. */
@Component({
  selector: 'rc-visit-page',
  imports: [Alert, DayPipe, Icon, LoadState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="rc-card rc-stack">
      <h1>{{ 'staff.link.title' | t }}</h1>
      <rc-load-state [of]="visit" />
      @if (visit.hasValue()) {
        @if (visit.value(); as v) {
          <p class="when"><strong>{{ v.day | day: 'long' }}, {{ v.time }}</strong></p>
          <p>{{ v.clinic }}, {{ v.branch }}</p>
          @if (state.summary()) {<rc-alert>{{ state.summary() }}</rc-alert>}
          @switch (v.state) {
            @case ('open') {<button type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()" (click)="confirm()">{{ 'staff.link.confirm' | t }}</button>}
            @case ('confirmed') {<p role="status"><span class="rc-badge rc-badge-success"><rc-icon name="check" />{{ 'staff.visit.confirmed' | t }}</span> {{ 'staff.link.thanks' | t }}</p>}
            @case ('changed') {<rc-alert kind="warning">{{ 'staff.link.changed' | t }}</rc-alert>}
          }
          @if (v.phone) {<p>{{ 'staff.link.cannot' | t }} <a [href]="'tel:' + v.phone">{{ v.phone }}</a></p>}
        } @else {<rc-alert>{{ 'staff.link.invalid' | t }}</rc-alert>}
      }
    </main>
  `,
  styles: `:host { display: grid; min-block-size: 100dvh; padding: var(--rc-space-4); place-items: center; } main { inline-size: min(28rem, 100%); } h1 { font-size: var(--rc-text-xl); } .when { font-size: var(--rc-text-lg); }`,
})
export default class VisitPage {
  private readonly http = inject(HttpClient);
  private readonly token = inject(ActivatedRoute).snapshot.fragment ?? '';
  private post = (path: string) => firstValueFrom(this.http.post<Visit>(`${API_BASE}/visit/${path}`, { token: this.token }));
  /** null: the link does not work. */
  protected readonly visit = resource({
    loader: () => this.post('link').catch((e): Visit | null => {
      if (e instanceof ApiError && (e.status === 404 || e.status === 400)) return null;
      throw e;
    }),
  });
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected async confirm(): Promise<void> {
    const v = await this.state.submit(() => this.post('confirm'));
    if (v) this.visit.set(v);
  }
}
