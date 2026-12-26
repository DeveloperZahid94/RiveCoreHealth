import { ChangeDetectionStrategy, Component, forwardRef, input, signal } from '@angular/core';
import { type ControlValueAccessor, NG_VALUE_ACCESSOR, type ValidatorFn } from '@angular/forms';
import { TranslatePipe } from '@rivecore/web-core';
import { Icon } from './icon';

export interface Period {
  /** 1 = Monday. */
  weekday: number;
  from: string;
  to: string;
  roomId?: string | null;
}

export const DAY_LABEL: Record<number, string> = {
  1: 'app.day.monday', 2: 'app.day.tuesday', 3: 'app.day.wednesday', 4: 'app.day.thursday', 5: 'app.day.friday', 6: 'app.day.saturday', 7: 'app.day.sunday',
};

/** Language-file key of what is wrong with one period, or ''. */
function problem(p: Period, all: readonly Period[]): string {
  if (!p.from || !p.to) return 'app.week.missing';
  if (p.to <= p.from) return 'app.week.order';
  return all.some((o) => o !== p && o.weekday === p.weekday && o.from < p.to && p.from < o.to) ? 'app.week.overlap' : '';
}
export const validWeek: ValidatorFn = (c) => ((c.value as Period[]).some((p) => problem(p, c.value)) ? { week: true } : null);

/** "13:00" + 60 -> "14:00", staying within the day. */
function later(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = Math.min(h * 60 + m + minutes, 23 * 60 + 45);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * The hours of a normal week. A break is the gap between two periods of a day.
 *   <rc-week-hours formControlName="hours" [empty]="'staff.branch.closed' | t" />   with the validator validWeek
 */
@Component({
  selector: 'rc-week-hours',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => WeekHours), multi: true }],
  template: `
    @for (d of days; track d) {
      @let day = label[d] | t;
      @let rows = of(d);
      <div class="day" role="group" [attr.aria-label]="day">
        <strong aria-hidden="true">{{ day }}</strong>
        <div class="rows">
          @for (p of rows; track $index) {
            @let wrong = problemOf(p);
            <div class="period">
              <input class="rc-input" type="time" [value]="p.from" [disabled]="disabled()" [attr.aria-label]="'app.week.from' | t: { day }" [attr.aria-invalid]="!!wrong || null" (change)="edit(p, { from: $any($event.target).value })" />
              <span aria-hidden="true">–</span>
              <input class="rc-input" type="time" [value]="p.to" [disabled]="disabled()" [attr.aria-label]="'app.week.to' | t: { day }" [attr.aria-invalid]="!!wrong || null" (change)="edit(p, { to: $any($event.target).value })" />
              @if (rooms().length) {
                <select class="rc-input room" [disabled]="disabled()" [attr.aria-label]="'app.week.room' | t: { day }" (change)="edit(p, { roomId: $any($event.target).value || null })">
                  <option value="" [selected]="!p.roomId">{{ 'app.week.noRoom' | t }}</option>
                  @for (r of rooms(); track r.id) {<option [value]="r.id" [selected]="r.id === p.roomId">{{ r.name }}</option>}
                </select>
              }
              @if (!disabled()) {<button type="button" class="rc-btn rc-btn-quiet rc-btn-icon" [attr.aria-label]="'app.week.remove' | t: { day, from: p.from, to: p.to }" (click)="remove(p)"><rc-icon name="close" /></button>}
            </div>
            @if (wrong) {<p class="error" role="alert"><rc-icon name="alert" />{{ wrong | t }}</p>}
          }
          @if (!rows.length) {<span class="rc-muted">{{ empty() }}</span>}
        </div>
        @if (!disabled()) {
          <div class="actions">
            <button type="button" class="rc-btn rc-btn-quiet" [attr.aria-label]="'app.week.addLabel' | t: { day }" (click)="add(d)"><rc-icon name="plus" />{{ 'app.week.add' | t }}</button>
            @if (!rows.length && before(d); as b) {<button type="button" class="rc-btn rc-btn-quiet" [attr.aria-label]="'app.week.sameLabel' | t: { day, other: (label[b] | t) }" (click)="copy(b, d)">{{ 'app.week.same' | t: { day: (label[b] | t) } }}</button>}
          </div>
        }
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .day { display: grid; grid-template-columns: 7.5rem minmax(0, 1fr) auto; align-items: start; gap: var(--rc-space-2) var(--rc-space-4); padding-block: var(--rc-space-2); border-block-end: 1px solid var(--rc-border); }
    .day:last-child { border-block-end: 0; }
    strong, .rows > .rc-muted { display: flex; align-items: center; min-block-size: var(--rc-target); }
    .rows { display: grid; gap: var(--rc-space-2); min-inline-size: 0; }
    .period { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-2); }
    .period input { inline-size: 7.5rem; }
    .room { inline-size: auto; max-inline-size: 12rem; }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; }
    .error { display: flex; gap: var(--rc-space-1); color: var(--rc-danger); }
    @media (max-width: 800px) {
      .day { grid-template-columns: minmax(0, 1fr); gap: 0; }
      .actions { justify-content: flex-start; margin-inline-start: calc(-1 * var(--rc-space-4)); }
    }
  `,
})
export class WeekHours implements ControlValueAccessor {
  /** What a day without hours is called: "Closed", "Not working". */
  readonly empty = input.required<string>();
  readonly rooms = input<readonly { id: string; name: string }[]>([]);
  protected readonly days = [1, 2, 3, 4, 5, 6, 7];
  protected readonly label = DAY_LABEL;
  protected readonly value = signal<readonly Period[]>([]);
  protected readonly disabled = signal(false);
  private changed: (v: readonly Period[]) => void = () => undefined;
  private touched: () => void = () => undefined;

  protected of = (day: number) => this.value().filter((p) => p.weekday === day);
  protected problemOf = (p: Period) => problem(p, this.value());
  /** The closest earlier day that has hours. */
  protected before = (day: number) => this.days.filter((d) => d < day && this.of(d).length).at(-1);

  protected add(day: number): void {
    const last = this.of(day).at(-1)?.to;
    this.set([...this.value(), { weekday: day, roomId: null, ...(last ? { from: later(last, 60), to: later(last, 300) } : { from: '09:00', to: '17:00' }) }]);
  }
  protected edit = (p: Period, change: Partial<Period>) => this.set(this.value().map((o) => (o === p ? { ...o, ...change } : o)));
  protected remove = (p: Period) => this.set(this.value().filter((o) => o !== p));
  protected copy = (from: number, to: number) => this.set([...this.value(), ...this.of(from).map((p) => ({ ...p, weekday: to }))]);
  private set(value: readonly Period[]): void {
    this.value.set(value);
    this.changed(value);
    this.touched();
  }

  writeValue = (v: readonly Period[] | null) => this.value.set(v ?? []);
  registerOnChange = (fn: (v: readonly Period[]) => void) => void (this.changed = fn);
  registerOnTouched = (fn: () => void) => void (this.touched = fn);
  setDisabledState = (off: boolean) => this.disabled.set(off);
}
