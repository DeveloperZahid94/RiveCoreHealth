import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, resource, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { API_BASE, type QueueScreen } from '@rivecore/contracts';
import { Alert, LoadState } from '@rivecore/ui';
import { ApiError, TranslatePipe } from '@rivecore/web-core';
import { firstValueFrom } from 'rxjs';

/** For the screen in the waiting room: numbers and rooms, never a name (docs 5.10). */
@Component({
  selector: 'rc-screen-page',
  imports: [Alert, LoadState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main>
      @if (last(); as s) {
        <header><h1>{{ s.clinic }}, {{ s.branch }}</h1><span>{{ s.time }}</span></header>
        @if (lost()) {<rc-alert kind="warning">{{ 'staff.screen.lost' | t }}</rc-alert>}
        <h2>{{ 'staff.screen.now' | t }}</h2>
        <ul aria-live="polite">@for (c of s.called; track c.number) {<li><strong>{{ c.number }}</strong><span>{{ c.room ?? ('staff.screen.desk' | t) }}</span></li>} @empty {<li class="none">{{ 'staff.screen.wait' | t }}</li>}</ul>
        <p>{{ 'staff.screen.waiting' | t: { n: s.waiting } }}</p>
      } @else if (screen.hasValue()) {<rc-alert>{{ 'staff.screen.invalid' | t }}</rc-alert>}
      @else {<rc-load-state [of]="screen" />}
    </main>
  `,
  styles: `
    main { display: grid; align-content: start; gap: 3vmin; min-block-size: 100dvh; padding: 5vmin; background: var(--rc-surface); font-size: clamp(1rem, 3.5vmin, 3rem); }
    header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2vmin; } h1, h2 { font-size: inherit; } h2 { color: var(--rc-text-muted); }
    ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 45vmin), 1fr)); gap: 3vmin; margin: 0; padding: 0; list-style: none; }
    li { display: grid; justify-items: center; padding: 3vmin; border: 2px solid var(--rc-brand); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); } li strong { color: var(--rc-brand-strong); font-size: clamp(4rem, 22vmin, 20rem); line-height: 1; } .none { border-color: var(--rc-border); }
  `,
})
export default class ScreenPage {
  private readonly http = inject(HttpClient);
  private readonly token = inject(ActivatedRoute).snapshot.fragment ?? '';
  /** null: the link has ended. */
  protected readonly screen = resource({
    loader: () => firstValueFrom(this.http.post<QueueScreen>(`${API_BASE}/public/queue-screen`, { token: this.token })).then(
      (s): QueueScreen | null => { this.kept.set(s); return s; },
      (e): QueueScreen | null => {
        if (!(e instanceof ApiError) || ![400, 404].includes(e.status)) throw e;
        this.kept.set(null);
        return null;
      }),
  });
  private readonly kept = signal<QueueScreen | null>(null);
  /** The last answer stays while the connection is away: an empty screen helps nobody. */
  protected readonly last = this.kept.asReadonly();
  protected readonly lost = computed(() => !!this.screen.error());
  constructor() {
    const timer = setInterval(() => this.screen.reload(), 5000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
