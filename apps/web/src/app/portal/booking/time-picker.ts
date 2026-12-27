import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, resource, signal } from '@angular/core';
import { Alert, Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { PortalApi } from '../portal-api';
import { addDays, DayPipe, otherZone } from '../portal-text';

export interface Picked { day: string; time: string }
const PARTS = [{ label: 'portal.when.morning', until: '12:00' }, { label: 'portal.when.afternoon', until: '17:00' }, { label: 'portal.when.evening', until: '24:01' }];

/** A week of days, and the free times of one of them, on the clinic's clock. */
@Component({
  selector: 'rc-time-picker',
  imports: [Alert, DayPipe, Icon, LoadState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-load-state [of]="week" />
    @if (week.hasValue()) {
      @let w = week.value();
      @if (zone(); as z) {<rc-alert kind="info">{{ 'portal.when.zone' | t: { zone: z } }}</rc-alert>}
      <div class="head"><button type="button" class="rc-btn rc-btn-icon" [disabled]="!canGoBack()" [attr.aria-label]="'portal.when.earlier' | t" (click)="go(-7)"><rc-icon name="back" /></button>
        <strong>{{ first() | day: 'date' }} – {{ lastShown() | day: 'date' }}</strong>
        <button type="button" class="rc-btn rc-btn-icon" [disabled]="!canGoOn()" [attr.aria-label]="'portal.when.later' | t" (click)="go(7)"><rc-icon class="flip" name="back" /></button></div>
      <div class="days" role="group" [attr.aria-label]="'portal.when.day' | t">
        @for (d of w.days; track d.day) {
          <button type="button" class="rc-btn day" [disabled]="!d.times.length" [attr.aria-pressed]="d.day === day()" (click)="wanted.set(d.day)">
            <span>{{ d.day | day: 'week' }}</span>&ngsp;<strong>{{ +d.day.slice(8) }}</strong>&ngsp;<span class="rc-spoken">{{ d.day | day: 'month' }}@if (!d.times.length) {, {{ 'portal.when.full' | t }}}</span></button>
        }
      </div>
      @if (day(); as chosen) {
        <h3>{{ chosen | day }}</h3>
        @for (p of parts(); track p.label) {
          <section [attr.aria-label]="p.label | t"><h4>{{ p.label | t }}</h4>
            <div class="times">@for (time of p.times; track time) {<button type="button" class="rc-btn" [disabled]="busy()" (click)="picked.emit({ day: chosen, time })">{{ time }}</button>}</div></section>
        }
      } @else {
        <div class="rc-stack none" role="status"><p>{{ (w.next ? 'portal.when.fullWeek' : 'portal.when.nothing') | t }}</p>
          @if (w.next; as next) {<button type="button" class="rc-btn rc-btn-primary" (click)="from.set(next)">{{ 'portal.when.next' | t: { day: next | day } }}</button>}</div>
      }
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--rc-space-4); } .head { display: flex; align-items: center; justify-content: space-between; } .flip { rotate: 180deg; }
    .days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--rc-space-1); } .day { position: relative; display: grid; justify-items: center; gap: 0; min-block-size: 60px; padding: var(--rc-space-1) 0; } .day span { font-size: var(--rc-text-xs); }
    h3 { font-size: var(--rc-text-lg); } h4 { margin-block-end: var(--rc-space-2); color: var(--rc-text-muted); font-size: var(--rc-text-sm); }
    .times { display: grid; grid-template-columns: repeat(auto-fill, minmax(5rem, 1fr)); gap: var(--rc-space-2); } .times .rc-btn { padding-inline: 0; font-variant-numeric: tabular-nums; } .none { justify-items: start; }
  `,
})
export class TimePicker {
  readonly branchId = input.required<string>();
  readonly serviceId = input.required<string>();
  /** Empty: whoever is free. */
  readonly practitionerId = input('');
  /** The visit being moved. */
  readonly visitId = input<string>();
  readonly busy = input(false);
  /** Change it to ask again, after somebody else was faster. */
  readonly version = input(0);
  readonly picked = output<Picked>();
  private readonly api = inject(PortalApi);
  /** Empty: today. */
  protected readonly from = signal('');
  protected readonly wanted = signal('');
  protected readonly week = resource({
    params: () => [this.branchId(), this.serviceId(), this.practitionerId(), this.visitId() ?? '', this.from(), this.version()].join('|'),
    loader: () => this.api.times({ branchId: this.branchId(), serviceId: this.serviceId(), visitId: this.visitId() }, this.practitionerId(), this.from()),
  });
  private readonly days = computed(() => (this.week.hasValue() ? this.week.value().days : []));
  protected readonly first = computed(() => this.days()[0]?.day ?? '');
  protected readonly lastShown = computed(() => this.days().at(-1)?.day ?? '');
  protected readonly canGoBack = computed(() => this.week.hasValue() && this.first() > this.week.value().today);
  protected readonly canGoOn = computed(() => this.week.hasValue() && this.lastShown() < this.week.value().last);
  /** The day that was chosen, or else the first with a free time. */
  protected readonly day = computed(() => {
    const free = this.days().filter((d) => d.times.length);
    return (free.find((d) => d.day === this.wanted()) ?? free[0])?.day;
  });
  protected readonly parts = computed(() => {
    const times = this.days().find((d) => d.day === this.day())?.times ?? [];
    return PARTS.map((p, i) => ({ label: p.label, times: times.filter((t) => t < p.until && (i === 0 || t >= PARTS[i - 1].until)) })).filter((p) => p.times.length);
  });
  protected readonly zone = computed(() => (this.week.hasValue() ? otherZone(this.week.value().timezone) : ''));

  constructor() {
    effect(() => {
      this.practitionerId(); // another person: start again at the first free day
      this.wanted.set('');
      this.from.set('');
    });
  }
  protected go(days: number): void {
    const { today } = this.week.value() ?? { today: '' }, to = addDays(this.first(), days);
    this.from.set(to < today ? today : to);
  }
}
