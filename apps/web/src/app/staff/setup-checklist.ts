import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Setup } from '@rivecore/contracts';
import { Icon, LoadState } from '@rivecore/ui';
import { ToastService, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from './clinic-api';
import { ClinicStore } from './clinic.store';

interface Step {
  key: keyof Setup['steps'];
  label: string;
  text: string;
  link: string;
}
/** In the order that works: a schedule needs a person, and the person's hours start from the branch's. */
const STEPS: Step[] = [
  { key: 'profile', label: 'staff.setup.profile', text: 'staff.setup.profileText', link: '/settings/clinic' },
  { key: 'hours', label: 'staff.setup.hours', text: 'staff.setup.hoursText', link: '/settings/branches' },
  { key: 'practitioner', label: 'staff.setup.practitioner', text: 'staff.setup.practitionerText', link: '/settings/staff' },
  { key: 'schedule', label: 'staff.setup.schedule', text: 'staff.setup.scheduleText', link: '/settings/schedules' },
  { key: 'prices', label: 'staff.setup.prices', text: 'staff.setup.pricesText', link: '/settings/services' },
  { key: 'staff', label: 'staff.setup.staff', text: 'staff.setup.staffText', link: '/settings/staff/new' },
];

/** First steps of a new clinic (CS-9). Each one ticks itself when the data is there. */
@Component({
  selector: 'rc-setup-checklist',
  imports: [Icon, LoadState, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-card rc-stack' },
  template: `
    <h2>{{ 'staff.setup.title' | t: { name: store.name() ?? '' } }}</h2>
    <rc-load-state [of]="setup" />
    @if (setup.hasValue()) {
      <p class="rc-muted">{{ 'staff.setup.progress' | t: { n: count(), all: steps.length } }}</p>
      <ol>
        @for (s of steps; track s.key) {
          @let done = setup.value().steps[s.key];
          <li [class.done]="done">
            <span class="mark"><rc-icon [name]="done ? 'check' : 'back'" /></span>
            <div><a [routerLink]="s.link">{{ s.label | t }}</a>@if (done) {<span class="rc-badge rc-badge-success">{{ 'staff.setup.stepDone' | t }}</span>}
              <p class="rc-muted">{{ s.text | t }}</p></div>
          </li>
        }
      </ol>
      <p>{{ 'staff.setup.import' | t }} <a routerLink="/settings/import">{{ 'staff.import.title' | t }}</a></p>
      <div><button type="button" class="rc-btn" [class.rc-btn-primary]="ready()" (click)="finish(setup.value().version)">{{ (ready() ? 'staff.setup.finish' : 'staff.setup.hide') | t }}</button></div>
    }
  `,
  styles: `
    ol { display: grid; margin: 0; padding: 0; list-style: none; }
    li { display: flex; gap: var(--rc-space-3); padding-block: var(--rc-space-3); border-block-end: 1px solid var(--rc-border); }
    .mark { display: grid; place-content: center; flex: none; inline-size: 2rem; block-size: 2rem; border: 2px solid var(--rc-border-strong); border-radius: var(--rc-radius-pill); color: var(--rc-text-muted); }
    li:not(.done) .mark rc-icon { rotate: 180deg; }
    .done .mark { background: var(--rc-success-soft); border-color: var(--rc-success); color: var(--rc-success); }
    a { display: inline-flex; align-items: center; min-block-size: var(--rc-target); margin-block: -0.6rem; margin-inline-end: var(--rc-space-2); font-size: var(--rc-text-md); font-weight: 600; }
  `,
})
export class SetupChecklist {
  protected readonly store = inject(ClinicStore);
  private readonly api = inject(ClinicApi);
  private readonly toasts = inject(ToastService);
  protected readonly steps = STEPS;
  protected readonly setup = resource({ loader: () => this.api.setup() });
  protected readonly count = computed(() => (this.setup.hasValue() ? STEPS.filter((s) => this.setup.value()?.steps[s.key]).length : 0));
  /** Inviting colleagues can wait. */
  protected readonly ready = computed(() => this.setup.hasValue() && STEPS.every((s) => s.key === 'staff' || this.setup.value()?.steps[s.key]));

  protected async finish(version: number): Promise<void> {
    try {
      await this.api.saveSettings('setup', version, { done: true });
      await this.store.load();
    } catch (e) {
      this.toasts.error((e as Error).message);
      this.setup.reload();
    }
  }
}
