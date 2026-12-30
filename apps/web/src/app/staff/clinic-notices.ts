import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, resource, signal } from '@angular/core';
import type { News } from '@rivecore/contracts';
import { Alert, Icon } from '@rivecore/ui';
import { SessionWatch, StaffAuth, TranslatePipe } from '@rivecore/web-core';
import { AdministrationApi } from './administration-api';
import { ClinicStore } from './clinic.store';

const KEY = 'rc.news'; // which news were read on this device: nothing about the clinic
const read = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]');
  } catch {
    return [];
  }
};
const mark = (n: News) => `${n.id}:${n.version}`;

/** Above every page: a guest is looking, this is a demo, news from RiveCoreHealth. */
@Component({
  selector: 'rc-clinic-notices',
  imports: [Alert, DatePipe, Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.guestUntil(); as until) {<rc-alert kind="warning">{{ 'staff.notice.guest' | t: { clinic: store.name() ?? '', time: (until | date: 'HH:mm') ?? '' } }} <button type="button" class="rc-btn" (click)="auth.signOut()">{{ 'staff.notice.leave' | t }}</button></rc-alert>}
    @if (stop(); as s) {<rc-alert kind="warning">{{ 'staff.notice.stop' | t: { from: (s.startsAt | date: 'd MMM, HH:mm') ?? '' } }} {{ s.message }}</rc-alert>}
    @if (store.clinic()?.isDemo) {<rc-alert kind="info">{{ 'staff.notice.demo' | t }}</rc-alert>}
    @for (n of news(); track n.id) {
      <rc-alert [kind]="n.important ? 'warning' : 'info'"><div class="news"><p><strong>{{ n.title }}</strong><br />{{ n.body }}</p>
        <button type="button" class="rc-btn rc-btn-quiet rc-btn-icon" [attr.aria-label]="'staff.notice.dismiss' | t: { title: n.title }" (click)="dismiss(n)"><rc-icon name="close" /></button></div></rc-alert>
    }
  `,
  styles: `
    :host { display: grid; gap: var(--rc-space-3); } :host:has(rc-alert) { margin-block-end: var(--rc-space-4); }
    .news { display: flex; align-items: start; gap: var(--rc-space-3); } p { flex: 1; margin: 0; white-space: pre-line; } .rc-btn-quiet { color: inherit; }
    @media print { :host { display: none; } }
  `,
})
export class ClinicNotices {
  private readonly api = inject(AdministrationApi);
  protected readonly store = inject(ClinicStore);
  protected readonly auth = inject(StaffAuth);
  private readonly watch = inject(SessionWatch);
  /** Planned maintenance. Once it has begun, the bar at the top of the page says so. */
  protected readonly stop = computed(() => { const s = this.watch.notice(); return s && new Date(s.startsAt).getTime() > Date.now() ? s : null; });
  private readonly seen = signal(read());
  private readonly all = resource({ loader: () => this.api.news() });
  // News are a help: if they cannot be loaded, the page goes on without them.
  protected readonly news = computed(() => (this.all.hasValue() ? this.all.value().filter((n) => !this.seen().includes(mark(n))) : []));

  constructor() {
    const timer = setInterval(() => this.all.reload(), 5 * 60_000); // a new message reaches people who never reload
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
  protected dismiss(n: News): void {
    this.seen.update((all) => [...all, mark(n)].slice(-50));
    localStorage.setItem(KEY, JSON.stringify(this.seen()));
  }
}
