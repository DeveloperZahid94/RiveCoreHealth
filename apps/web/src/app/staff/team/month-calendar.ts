import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { TeamDay } from '@rivecore/contracts';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { DAY, hours, weekday, WEEKDAYS } from './team-text';

/** A month of one person: what each day was. A day with something behind it can be opened. */
@Component({
  selector: 'rc-month-calendar',
  imports: [DayPipe, Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <table><thead><tr>@for (w of weekdays; track w.n) {<th scope="col"><span aria-hidden="true">{{ w.short }}</span><span class="rc-spoken">{{ w.long }}</span></th>}</tr></thead>
      <tbody>@for (week of weeks(); track $index) {<tr>@for (d of week; track $index) {
        @if (d) {
          @let k = kinds[d.status];
          <td><button type="button" [class]="k.tone" [class.today]="d.day === today()" [attr.aria-current]="d.day === today() ? 'date' : null" (click)="picked.emit(d)">
            <span class="rc-spoken">{{ d.day | day }}: </span><span class="n" aria-hidden="true">{{ +d.day.slice(8) }}</span>
            <span class="what">@if (k.icon) {<rc-icon [name]="k.icon" />}@if (d.status !== 'upcoming') {<span class="word" [class.rc-spoken]="d.status === 'none'">{{ d.holiday || d.leave || (k.label | t) }}</span>}</span>
            @if (d.in) {<span class="time">{{ d.in }}@if (d.out) {–{{ d.out }}}</span>}
            @if (d.missed || d.late) {<span class="flag"><rc-icon name="alert" /><span class="word">{{ (d.missed ? 'staff.team.missed' : 'staff.team.late') | t: { time: text(d.late) } }}</span></span>}
          </button></td>
        } @else {<td></td>}
      }</tr>}</tbody></table>
  `,
  styles: `
    table { inline-size: 100%; border-spacing: 4px; table-layout: fixed; border-collapse: separate; } th { padding: var(--rc-space-1); color: var(--rc-text-muted); font-size: var(--rc-text-xs); }
    td { padding: 0; block-size: 5.5rem; vertical-align: top; }
    button { display: grid; align-content: start; justify-items: start; gap: 2px; inline-size: 100%; block-size: 100%; min-block-size: 3.25rem; padding: var(--rc-space-2); border: 1px solid var(--rc-border); border-radius: var(--rc-radius); background: var(--rc-surface-raised); color: var(--rc-text); font: inherit; font-size: var(--rc-text-xs); text-align: start; cursor: pointer; }
    button:hover { border-color: var(--rc-brand); }
    .n { font-size: var(--rc-text-sm); font-weight: 700; } .what, .flag { display: flex; align-items: center; gap: 2px; max-inline-size: 100%; } .word { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .time { white-space: nowrap; }
    .success { background: var(--rc-success-soft); border-color: transparent; } .success .what { color: var(--rc-success); } .warning { background: var(--rc-warning-soft); border-color: transparent; } .warning .what { color: var(--rc-warning); }
    .danger { background: var(--rc-danger-soft); border-color: transparent; } .danger .what { color: var(--rc-danger); } .info { background: var(--rc-info-soft); border-color: transparent; } .info .what { color: var(--rc-info); }
    .off { background: var(--rc-surface-sunken); border-color: transparent; color: var(--rc-text-muted); } .flag { color: var(--rc-danger); font-weight: 600; }
    .none { border-style: dashed; color: var(--rc-text-muted); background: none; }
    .today { outline: 2px solid var(--rc-brand); outline-offset: 1px; }
    @media (max-width: 700px) {
      table { border-spacing: 2px; } td { block-size: 3.5rem; } button { justify-items: center; padding: var(--rc-space-1); }
      .word, .time { position: absolute; overflow: hidden; inline-size: 1px; block-size: 1px; clip-path: inset(50%); } /* still read out; a tap shows it */
    }
  `,
})
export class MonthCalendar {
  readonly days = input.required<readonly TeamDay[]>();
  readonly today = input.required<string>();
  readonly picked = output<TeamDay>();
  protected readonly weekdays = WEEKDAYS;
  protected readonly kinds = DAY;
  protected text = hours;
  protected readonly weeks = computed(() => {
    const all = this.days(), cells: (TeamDay | null)[] = [...Array<null>(all.length ? weekday(all[0].day) - 1 : 0).fill(null), ...all];
    while (cells.length % 7) cells.push(null);
    return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  });
}
