import { ChangeDetectionStrategy, Component, computed, inject, input, resource } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { localDay } from '@rivecore/domain';
import { Icon, LoadState, TableCards } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe, statusOf } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { SchedulingApi } from '../scheduling-api';

/** The day on paper, one table per practitioner (AP-11). */
@Component({
  selector: 'rc-day-sheet-page',
  imports: [BranchPicker, DayPipe, Icon, LoadState, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-row screen">
      <a class="rc-btn" routerLink="/appointments" [queryParams]="{ day: date() }"><rc-icon name="back" />{{ 'staff.calendar.title' | t }}</a>
      <input class="rc-input" type="date" [attr.aria-label]="'staff.calendar.goTo' | t" [value]="date()" (change)="show({ day: $any($event.target).value })" />
      <rc-branch-picker />
      @if (data.hasValue()) {
        <select class="rc-input" [attr.aria-label]="'staff.slots.practitioner' | t" (change)="show({ person: $any($event.target).value })"><option value="">{{ 'staff.sheet.everyone' | t }}</option>@for (p of data.value().practitioners; track p.id) {<option [value]="p.id" [selected]="p.id === whose()">{{ p.name }}</option>}</select>
      }
      <button type="button" class="rc-btn rc-btn-primary" (click)="print()">{{ 'staff.sheet.print' | t }}</button>
    </div>
    <h1 class="rc-page-title">{{ 'staff.sheet.title' | t }}: {{ date() | day: 'long' }}</h1>
    <p class="rc-muted">{{ store.name() }}, {{ branch.name() }}</p>
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @for (s of sheets(); track s.id) {
      <section>
        <h2>{{ s.name }}</h2>
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="s.name">
          <table class="rc-table rc-table-compact">
            <thead><tr><th scope="col">{{ 'staff.slots.time' | t }}</th><th scope="col">{{ 'staff.sheet.patient' | t }}</th><th scope="col">{{ 'staff.field.phone' | t }}</th><th scope="col">{{ 'staff.book.service' | t }}</th><th scope="col">{{ 'staff.book.room' | t }}</th><th scope="col">{{ 'staff.field.status' | t }}</th><th scope="col">{{ 'staff.book.note' | t }}</th></tr></thead>
            <tbody>@for (a of s.appointments; track a.id) {<tr><td>{{ a.from }}–{{ a.to }}</td><th scope="row">{{ a.patient.fullName }}&ngsp;<span class="rc-muted">{{ a.patient.mrn }}</span></th><td>{{ a.patient.phone }}</td><td>{{ a.service }}</td><td>{{ a.room }}</td><td>{{ statusOf(a).label | t }}</td><td>{{ a.note }}</td></tr>}</tbody>
          </table>
        </div>
      </section>
    } @empty {@if (data.hasValue()) {<p>{{ 'staff.calendar.nothing' | t }}</p>}}
  `,
  styles: `
    .rc-page-title { margin: 0; }
    .screen .rc-input { inline-size: auto; }
    h2 { margin-block-end: var(--rc-space-2); font-size: var(--rc-text-lg); }
    @media print { .screen { display: none; } section { break-inside: avoid-page; } .rc-table-wrap { overflow: visible; } }
  `,
})
export default class DaySheetPage {
  readonly day = input<string>();
  readonly person = input<string>();
  private readonly api = inject(SchedulingApi);
  private readonly router = inject(Router);
  protected readonly branch = inject(BranchStore);
  protected readonly store = inject(ClinicStore);
  protected readonly statusOf = statusOf;
  protected readonly date = computed(() => this.day() || localDay(new Date(), this.branch.branch()?.timezone ?? 'UTC'));
  protected readonly data = resource({ params: () => { const id = this.branch.id(); return id ? { id, day: this.date() } : undefined; }, loader: ({ params }) => this.api.calendar(params.id, params.day, 1) });
  /** Your own sheet first: the morning email leads here. */
  protected readonly whose = computed(() => this.person() ?? (this.data.hasValue() ? this.data.value().me : null) ?? '');
  protected readonly sheets = computed(() => {
    if (!this.data.hasValue()) return [];
    const { practitioners, appointments } = this.data.value();
    return practitioners.filter((p) => !this.whose() || p.id === this.whose())
      .map((p) => ({ ...p, appointments: appointments.filter((a) => a.practitionerId === p.id && a.status !== 'cancelled') })).filter((p) => p.appointments.length);
  });
  protected show = (change: { day?: string; person?: string }) => void this.router.navigate([], { queryParams: change, queryParamsHandling: 'merge' });
  protected print = () => window.print();
}
