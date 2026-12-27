import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, model, resource, signal } from '@angular/core';
import type { Slot } from '@rivecore/contracts';
import { addDays } from '@rivecore/domain';
import { Icon, LoadState } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { dayText } from '../appointment-text';
import { SchedulingApi } from '../scheduling-api';

export interface Choice {
  practitionerId: string;
  day: string;
  time: string;
}
/** Seven days with their free times. A time that is not offered can be typed; the database decides. */
@Component({
  selector: 'rc-slot-picker',
  imports: [Icon, LoadState, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="days">
      <button type="button" class="rc-btn rc-btn-icon" [disabled]="from() <= today()" [attr.aria-label]="'staff.slots.earlier' | t" (click)="go(-7)"><rc-icon name="back" /></button>
      <div class="week" role="group" [attr.aria-label]="'staff.slots.day' | t">
        @for (d of days(); track d.day) {
          <button type="button" class="rc-btn" [class.none]="!d.free" [attr.aria-pressed]="d.day === day()" (click)="picked.set(d.day)"><span>{{ d.text }}</span><small>{{ 'staff.slots.free' | t: { n: d.free } }}</small></button>
        }
      </div>
      <button type="button" class="rc-btn rc-btn-icon later" [attr.aria-label]="'staff.slots.later' | t" (click)="go(7)"><rc-icon name="back" /></button>
    </div>
    <rc-load-state [of]="slots" />
    @if (slots.hasValue()) {
      @for (p of times(); track p.id) {
        <div role="group" [attr.aria-label]="p.name">
          <h3>{{ p.name }}</h3>
          <div class="times">
            @for (s of p.slots; track s.time) {<button type="button" class="rc-btn" [attr.aria-pressed]="chosen(s)" (click)="choice.set({ practitionerId: s.practitionerId, day: s.day, time: s.time })">{{ s.time }}</button>}
          </div>
        </div>
      } @empty {<p class="rc-muted">{{ 'staff.slots.nothing' | t }}</p>}
    }
    <details [open]="typing()" (toggle)="typing.set($any($event.target).open)">
      <summary>{{ 'staff.slots.other' | t }}</summary>
      <div class="rc-fields">
        <label>{{ 'staff.slots.practitioner' | t }}<select class="rc-input" (change)="type({ practitionerId: $any($event.target).value })">
          @for (p of people(); track p.id) {<option [value]="p.id" [selected]="p.id === typed().practitionerId">{{ p.name }}</option>}</select></label>
        <label>{{ 'staff.slots.date' | t }}<input class="rc-input" type="date" [min]="today()" [value]="typed().day" (change)="type({ day: $any($event.target).value })" /></label>
        <label>{{ 'staff.slots.time' | t }}<input class="rc-input" type="time" [value]="typed().time" (change)="type({ time: $any($event.target).value })" /></label>
      </div>
    </details>
  `,
  styles: `
    .days { display: flex; min-inline-size: 0; gap: var(--rc-space-2); }
    .week { display: grid; flex: 1; min-inline-size: 0; grid-auto-columns: minmax(6.5rem, 1fr); grid-auto-flow: column; gap: var(--rc-space-2); overflow-x: auto; padding: 3px; }
    .week .rc-btn { flex-direction: column; gap: 0; padding: var(--rc-space-1) var(--rc-space-2); }
    .week .none:not([aria-pressed='true']) { background: var(--rc-surface-sunken); }
    small { color: var(--rc-text-muted); font-weight: 400; }
    .later rc-icon { rotate: 180deg; }
    h3 { margin-block-end: var(--rc-space-2); font-size: var(--rc-text-sm); }
    .times { display: flex; flex-wrap: wrap; gap: var(--rc-space-2); }
    .times .rc-btn { min-inline-size: 5rem; }
    summary { display: list-item; min-block-size: var(--rc-target); padding-block: var(--rc-space-3); font-weight: 600; cursor: pointer; }
    label { display: grid; gap: var(--rc-space-1); font-weight: 600; }
  `,
})
export class SlotPicker {
  readonly branchId = input.required<string>();
  readonly serviceId = input.required<string>();
  /** Empty: whoever is free. */
  readonly practitionerId = input('');
  /** The appointment being moved. */
  readonly except = input('');
  readonly today = input.required<string>();
  readonly people = input.required<readonly { id: string; name: string }[]>();
  readonly choice = model<Choice | null>(null);
  private readonly api = inject(SchedulingApi);
  private readonly i18n = inject(I18n);

  protected readonly from = linkedSignal(() => { const c = this.start(); return c && c > this.today() ? c : this.today(); });
  /** Where to begin; later choices do not move the week. */
  readonly start = input('');
  protected readonly slots = resource({
    params: () => ({ branch: this.branchId(), serviceId: this.serviceId(), practitionerId: this.practitionerId(), from: this.from(), except: this.except() }),
    loader: ({ params: { branch, ...q } }) => this.api.free(branch, { ...q, days: 7 }),
  });
  private readonly all = computed(() => (this.slots.hasValue() ? this.slots.value() : []));
  protected readonly days = computed(() => Array.from({ length: 7 }, (_, i) => {
    const day = addDays(this.from(), i);
    return { day, text: dayText(day).replace(/ \d{4}$/, '').replace(',', ''), free: new Set(this.all().filter((s) => s.day === day).map((s) => s.time)).size };
  }));
  /** The day looked at: the one chosen, or the first with a free time. */
  protected readonly picked = linkedSignal<string, string | null>({ source: this.from, computation: () => null });
  protected readonly day = computed(() => {
    const chosen = this.choice()?.day, days = this.days();
    return this.picked() ?? (days.some((d) => d.day === chosen) ? chosen : days.find((d) => d.free)?.day) ?? this.from();
  });
  protected readonly times = computed(() => {
    const slots = this.all().filter((s) => s.day === this.day());
    return this.people().map((p) => ({ ...p, slots: slots.filter((s) => s.practitionerId === p.id) })).filter((p) => p.slots.length);
  });
  protected chosen = (s: Slot) => { const c = this.choice(); return c?.practitionerId === s.practitionerId && c.day === s.day && c.time === s.time; };

  protected readonly typing = signal(false);
  protected readonly typed = computed(() => this.choice() ?? { practitionerId: this.practitionerId() || (this.people()[0]?.id ?? ''), day: this.day(), time: '' });
  protected type(change: Partial<Choice>): void {
    const next = { ...this.typed(), ...change };
    this.choice.set(next);
    if (change.day) this.picked.set(null);
  }
  protected go(days: number): void {
    const to = addDays(this.from(), days);
    this.from.set(to < this.today() ? this.today() : to);
  }
  reload = () => this.slots.reload();
  /** "Mon 4 Jan 2027, 09:00, Dr Dana" */
  text(c: Choice): string {
    return this.i18n.t('staff.slots.chosen', { day: dayText(c.day), time: c.time, name: this.people().find((p) => p.id === c.practitionerId)?.name ?? '' });
  }
}
