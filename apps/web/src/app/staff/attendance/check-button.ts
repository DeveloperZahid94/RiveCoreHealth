import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from '../clinic.store';
import { AttendanceStore } from './attendance.store';
import { CheckDialog } from './check-dialog';

/** In the header for whoever checks in and out. The first time each day it asks by itself. */
@Component({
  selector: 'rc-check-button',
  imports: [CheckDialog, Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown(); as now) {
      <button type="button" class="rc-btn" [class.on]="now.may === 'out'" (click)="open.set(true)"><rc-icon name="clock" /><span>{{ (now.may === 'out' ? 'staff.check.out' : 'staff.check.in') | t }}</span>@if (now.since; as s) {<small>{{ 'staff.check.since' | t: { time: s.time } }}</small>}</button>
    }
    @if (open()) {@defer {<rc-check-dialog (done)="close()" />}}
  `,
  styles: `
    .on { border-color: var(--rc-success); color: var(--rc-success); } small { font-weight: 500; }
    @media (max-width: 1024px) { small { display: none; } }
    @media (max-width: 600px) { button { inline-size: var(--rc-target); padding: 0; } span { position: absolute; overflow: hidden; inline-size: 1px; block-size: 1px; clip-path: inset(50%); } }
  `,
})
export class CheckButton {
  protected readonly store = inject(AttendanceStore);
  private readonly clinic = inject(ClinicStore);
  protected readonly open = signal(false);
  protected readonly shown = computed(() => { const n = this.store.now(); return n?.may && !this.clinic.readOnly() ? n : null; });

  constructor() {
    effect(() => {
      if (this.store.ask()) untracked(() => this.open.set(true));
    });
  }
  protected close(): void {
    this.store.later(); // asks once; the button stays
    this.open.set(false);
  }
}
