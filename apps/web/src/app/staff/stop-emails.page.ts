import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { API_BASE, type RecallLink } from '@rivecore/contracts';
import { Alert, Icon, LoadState } from '@rivecore/ui';
import { ApiError, FormState, TranslatePipe } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';

/** Behind "No more of these emails". A button does it, not the visit: mail programs open links by themselves. */
@Component({
  selector: 'rc-stop-emails-page',
  imports: [Alert, Icon, LoadState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="rc-card rc-stack">
      <h1>{{ 'staff.stop.title' | t }}</h1>
      <rc-load-state [of]="link" />
      @if (link.hasValue()) {
        @if (link.value(); as l) {
          @if (state.summary()) {<rc-alert>{{ state.summary() }}</rc-alert>}
          @if (l.stopped) {<p role="status"><rc-icon name="check" /> {{ 'staff.stop.done' | t: { clinic: l.clinic } }}</p>}
          @else {<p>{{ 'staff.stop.text' | t: { clinic: l.clinic } }}</p><button type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()" (click)="stop()">{{ 'staff.stop.confirm' | t }}</button>}
        } @else {<rc-alert>{{ 'staff.link.invalid' | t }}</rc-alert>}
      }
    </main>
  `,
  styles: `:host { display: grid; min-block-size: 100dvh; padding: var(--rc-space-4); place-items: center; } main { inline-size: min(28rem, 100%); } h1 { font-size: var(--rc-text-xl); }`,
})
export default class StopEmailsPage {
  private readonly http = inject(HttpClient);
  private readonly token = inject(ActivatedRoute).snapshot.fragment ?? '';
  private post = (path: string) => firstValueFrom(this.http.post<RecallLink>(`${API_BASE}/public/recall-emails/${path}`, { token: this.token }));
  protected readonly link = resource({
    loader: () => this.post('get').catch((e): RecallLink | null => {
      if (e instanceof ApiError && [400, 404].includes(e.status)) return null;
      throw e;
    }),
  });
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected async stop(): Promise<void> {
    const l = await this.state.submit(() => this.post('stop'));
    if (l) this.link.set(l);
  }
}
