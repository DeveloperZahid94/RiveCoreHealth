import { ChangeDetectionStrategy, Component, computed, effect, type ElementRef, inject, input, output, resource, signal, viewChild } from '@angular/core';
import { Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { PortalApi } from '../portal-api';
import { addDays, DayPipe, otherZone } from '../portal-text';
import { fewAtOnce, FewArrows } from './few';

export interface Picked { day: string; time: string }
const PARTS = [{ label: 'portal.when.morning', until: '12:00' }, { label: 'portal.when.afternoon', until: '17:00' }, { label: 'portal.when.evening', until: '24:01' }];

/** A week of days, and the free times of one part of one of them, on the clinic's clock. It fits in the window. */
@Component({
  selector: 'rc-time-picker',
  imports: [DayPipe, FewArrows, Icon, LoadState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-load-state [of]="week" />
    @if (week.hasValue()) {
      @let w = week.value();
      @if (zone(); as z) {<p class="rc-muted zone">{{ 'portal.when.zone' | t: { zone: z } }}</p>}
      <div class="head"><button type="button" class="rc-btn rc-btn-quiet rc-btn-icon" [disabled]="!canGoBack()" [attr.aria-label]="'portal.when.earlier' | t" (click)="go(-7)"><rc-icon name="back" /></button>
        <strong>{{ first() | day: 'date' }} – {{ lastShown() | day: 'date' }}</strong>
        <button type="button" class="rc-btn rc-btn-quiet rc-btn-icon" [disabled]="!canGoOn()" [attr.aria-label]="'portal.when.later' | t" (click)="go(7)"><rc-icon class="flip" name="back" /></button></div>
      <div class="days" role="group" [attr.aria-label]="'portal.when.day' | t">
        @for (d of w.days; track d.day) {
          <button type="button" class="rc-btn day" [disabled]="!d.times.length" [attr.aria-pressed]="d.day === day()" (click)="wanted.set(d.day)">
            <span>{{ d.day | day: 'week' }}</span>&ngsp;<strong>{{ +d.day.slice(8) }}</strong>&ngsp;<span class="rc-spoken">{{ d.day | day: 'month' }}@if (!d.times.length) {, {{ 'portal.when.full' | t }}}</span></button>
        }
      </div>
      @if (day(); as chosen) {
        <div class="parts" role="group" [attr.aria-label]="'portal.when.part' | t">
          @for (p of parts(); track p.label) {<button type="button" [disabled]="!p.times.length" [attr.aria-pressed]="p.label === part()?.label" (click)="wantedPart.set(p.label)">{{ p.label | t }}</button>}
        </div>
        <div #box class="times" role="group" [attr.aria-label]="chosen | day">@for (time of few.rows(); track time) {<button type="button" class="rc-btn" [disabled]="busy()" (click)="picked.emit({ day: chosen, time })">{{ time }}</button>}</div>
        <rc-few-arrows [of]="few" />
      } @else {
        <div class="rc-stack none" role="status"><p>{{ (w.next ? 'portal.when.fullWeek' : 'portal.when.nothing') | t }}</p>
          @if (w.next; as next) {<button type="button" class="rc-btn rc-btn-primary" (click)="from.set(next)">{{ 'portal.when.next' | t: { day: next | day } }}</button>}</div>
      }
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--rc-space-3); } .zone { margin: 0; font-size: var(--rc-text-sm); } .head { display: flex; align-items: center; justify-content: space-between; } .flip { rotate: 180deg; }
    .days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--rc-space-1); } .day { position: relative; display: grid; justify-items: center; gap: 0; min-block-size: 56px; padding: var(--rc-space-1) 0; } .day span { font-size: var(--rc-text-xs); } .day:disabled { border-color: transparent; background: none; }
    .day[aria-pressed='true'] { border-color: var(--rc-brand); background: var(--rc-brand); color: var(--rc-text-on-brand); }
    .parts { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 2px; padding: 3px; border-radius: var(--rc-radius); background: var(--rc-surface-sunken); }
    .parts button { min-block-size: var(--rc-target); padding: 0 var(--rc-space-1); border: 0; border-radius: calc(var(--rc-radius) - 2px); background: none; color: var(--rc-text); font: inherit; font-size: var(--rc-text-sm); font-weight: 600; cursor: pointer; } .parts button:disabled { color: var(--rc-text-muted); opacity: 0.55; cursor: default; }
    .parts [aria-pressed='true'] { background: var(--rc-surface-raised); color: var(--rc-brand-strong); box-shadow: var(--rc-shadow-1); }
    .times { display: grid; grid-template-columns: repeat(auto-fill, minmax(4rem, 1fr)); gap: 6px; } .times .rc-btn { padding-inline: 0; font-variant-numeric: tabular-nums; } .times .rc-btn:hover:enabled { border-color: var(--rc-brand); background: var(--rc-brand-soft); color: var(--rc-brand-strong); } .none { justify-items: start; }
    @media (max-width: 600px) { :host { gap: var(--rc-space-2); } }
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
    return PARTS.map((p, i) => ({ label: p.label, times: times.filter((t) => t < p.until && (i === 0 || t >= PARTS[i - 1].until)) }));
  });
  protected readonly wantedPart = signal('');
  /** The part that was chosen, or else the first with a free time. */
  protected readonly part = computed(() => {
    const free = this.parts().filter((p) => p.times.length);
    return free.find((p) => p.label === this.wantedPart()) ?? free[0];
  });
  private readonly box = viewChild<ElementRef<HTMLElement>>('box');
  protected readonly few = fewAtOnce({ all: () => this.part()?.times ?? [], box: this.box, row: 50, least: 2, reset: () => `${this.day()} ${this.part()?.label}` });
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
