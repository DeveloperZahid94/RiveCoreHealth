import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { TeamDay } from '@rivecore/contracts';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DAY, hours } from './team-text';

/** What one day was, in words: also what a small calendar has no room for. */
@Component({
  selector: 'rc-day-facts',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let d = day();
    <span class="rc-badge" [class]="badge()">@if (kind().icon; as i) {<rc-icon [name]="i" />}{{ kind().label | t }}</span>
    @if (d.holiday) {<span>{{ d.holiday }}</span>}
    @if (d.leave) {<span>{{ d.leave }}@if (d.halfLeave) { ({{ 'staff.team.leave.half' | t }})}</span>}
    @if (d.in) {<span>{{ d.in }}@if (d.out) { – {{ d.out }}}</span>}
    @if (d.minutes) {<span>{{ 'staff.team.workedTime' | t: { time: time(d.minutes) } }}</span>}
    @if (d.late) {<span class="late"><rc-icon name="alert" />{{ 'staff.team.late' | t: { time: time(d.late) } }}</span>}
    @if (d.rejected) {<span class="why">{{ d.rejected }}</span>}
    @if (d.missed) {<span class="late"><rc-icon name="alert" />{{ 'staff.team.missed' | t }}</span>}
  `,
  styles: `:host { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-2) var(--rc-space-4); } .late { display: inline-flex; align-items: center; gap: var(--rc-space-1); color: var(--rc-danger); font-weight: 600; } .why { overflow-wrap: anywhere; }`,
})
export class DayFacts {
  readonly day = input.required<Pick<TeamDay, 'status' | 'holiday' | 'leave' | 'in' | 'out' | 'minutes' | 'late' | 'missed' | 'rejected'> & { halfLeave?: boolean }>();
  protected readonly kind = computed(() => DAY[this.day().status]);
  protected readonly badge = computed(() => (this.kind().tone && !['off', 'none'].includes(this.kind().tone) ? `rc-badge-${this.kind().tone}` : ''));
  protected readonly time = hours;
}
