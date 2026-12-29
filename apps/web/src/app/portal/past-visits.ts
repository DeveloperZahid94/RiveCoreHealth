import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PortalAppointment } from '@rivecore/contracts';
import { Icon, Pager } from '@rivecore/ui';
import { listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe, dayText, visitLabel } from './portal-text';
import { PortalStore } from './portal.store';

/** Earlier visits as a line through time; each opens its page, with what the clinic gave the patient there. */
@Component({
  selector: 'rc-past-visits',
  imports: [DayPipe, Icon, Pager, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol>@for (v of pages.rows(); track v.id) {
      <li><a [routerLink]="store.base() + '/visits/' + v.id">
        <span class="day" aria-hidden="true"><strong>{{ +v.day.slice(8) }}</strong>{{ month(v.day) }}</span>
        <span class="what"><span class="rc-spoken">{{ v.day | day }}</span><strong>{{ v.service }}</strong><small>{{ v.patient }}, {{ v.practitioner }}</small>
          <small class="tags"><span>{{ labelOf(v).label | t }}</span>@if (v.files) {<span class="has"><rc-icon name="file" />{{ (v.files === 1 ? 'portal.visits.oneFile' : 'portal.visits.files') | t: { n: v.files } }}</span>}</small></span>
        <span class="go" aria-hidden="true">›</span></a></li>
    }</ol><rc-pager [of]="pages" />
  `,
  styles: `
    ol { margin: 0; padding: 0; list-style: none; } li + li { border-block-start: 1px solid var(--rc-border); }
    a { display: flex; align-items: center; gap: var(--rc-space-4); padding-block: var(--rc-space-3); color: var(--rc-text); text-decoration: none; } a:hover .what > strong { text-decoration: underline; text-underline-offset: 4px; }
    .day { display: grid; justify-items: center; flex: none; inline-size: 3.25rem; padding-block: var(--rc-space-2); border-radius: var(--rc-radius); background: var(--rc-surface-sunken); color: var(--rc-text-muted); font-size: var(--rc-text-xs); } .day strong { color: var(--rc-text); font-size: var(--rc-text-lg); font-weight: 500; line-height: 1.1; }
    .what { display: grid; gap: 2px; flex: 1; min-inline-size: 0; overflow-wrap: anywhere; } small { color: var(--rc-text-muted); font-size: var(--rc-text-sm); } .tags { display: flex; flex-wrap: wrap; gap: 0 var(--rc-space-3); } .has { display: inline-flex; align-items: center; gap: var(--rc-space-1); color: var(--rc-brand-strong); font-weight: 600; }
    .go { color: var(--rc-text-muted); font-size: 1.5rem; }
  `,
})
export class PastVisits {
  readonly visits = input.required<PortalAppointment[]>();
  protected readonly pages = listPages(() => this.visits());
  protected readonly store = inject(PortalStore);
  protected readonly labelOf = visitLabel;
  protected month = (day: string) => dayText(day, 'date').split(' ')[1];
}
