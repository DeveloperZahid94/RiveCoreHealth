import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { Shift, TeamDay } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { ClinicStore } from '../clinic.store';
import { injectSaved } from '../forms';
import { TeamApi } from '../team-api';
import { DayFacts } from './day-facts';
import { ShiftCard } from './shift-card';
import { ShiftForm } from './shift-form';

/** One day of one person for who manages them: every check-in with its picture and place, to correct, add or reject (AT-7, AT-12). */
@Component({
  selector: 'rc-day-dialog',
  imports: [Alert, DayFacts, DayPipe, Dialog, Field, Icon, InputDirective, ReactiveFormsModule, RouterLink, ShiftCard, ShiftForm, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog #one [heading]="person()?.name ?? ''" [wide]="true" (closed)="closed.emit()">
      @if (person(); as p) {
        @if (day(); as d) {
          <div class="rc-stack"><p class="rc-muted">{{ on() | day: 'long' }}</p><rc-day-facts [day]="d" />
            @if (d.rejected) {<rc-alert kind="warning">{{ 'staff.team.rejectedText' | t }}</rc-alert>}
            @if (failed()) {<rc-alert>{{ failed() }}</rc-alert>}
            <div class="cards">@for (s of shifts(); track s.id) {<rc-shift-card [shift]="s">@if (!clinic.readOnly()) {<div><button type="button" class="rc-btn" (click)="form().open(p, s.day, s)">{{ 'staff.team.correct' | t }}</button></div>}</rc-shift-card>} @empty {<p class="rc-muted">{{ 'staff.team.noShift' | t }}</p>}</div>
            @if (!clinic.readOnly()) {
              <div class="rc-row"><button type="button" class="rc-btn" (click)="form().open(p, on(), null)"><rc-icon name="plus" />{{ 'staff.team.addShift' | t }}</button>
                @if (d.rejected) {<button type="button" class="rc-btn" [disabled]="busy()" (click)="accept()"><rc-icon name="check" />{{ 'staff.team.accept' | t }}</button>}
                @else if (shifts().length) {<button type="button" class="rc-btn rc-btn-danger" (click)="ask()"><rc-icon name="close" />{{ 'staff.team.reject' | t }}</button>}</div>
            }</div>
        }
      }
      @if (monthLink() && person()) {<a rcDialogActions class="rc-btn" [routerLink]="['/team/people', person()?.id]" (click)="one.close()">{{ 'staff.team.wholeMonth' | t }}</a>}
      <button rcDialogActions type="button" class="rc-btn" (click)="one.close()">{{ 'staff.close' | t }}</button>
    </rc-dialog>
    <rc-dialog #why [heading]="'staff.team.reject' | t">
      <form id="reject-form" class="rc-stack" [formGroup]="reject" (ngSubmit)="send()" novalidate>
        <p>{{ 'staff.team.rejectText' | t: { name: person()?.name ?? '' } }}</p>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="'staff.team.reason' | t" [error]="state.error('reason')" [required]="true"><input rcInput maxlength="300" formControlName="reason" autocomplete="off" /></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="why.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="reject-form" class="rc-btn rc-btn-danger" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.team.reject' | t }}</button>
    </rc-dialog>
    <rc-shift-form (saved)="changed.emit()" />
  `,
  styles: `.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); gap: var(--rc-space-3); }`,
})
export class DayDialog {
  readonly person = input<{ id: string; name: string }>();
  readonly day = input<Omit<TeamDay, 'day' | 'halfLeave'> & { halfLeave?: boolean }>();
  readonly on = input.required<string>();
  readonly all = input.required<readonly Shift[]>();
  /** Offer the way to the whole month. */
  readonly monthLink = input(false);
  readonly changed = output();
  readonly closed = output();
  private readonly api = inject(TeamApi);
  private readonly notices = injectSaved();
  protected readonly clinic = inject(ClinicStore);
  protected readonly form = viewChild.required(ShiftForm);
  private readonly one = viewChild.required<Dialog>('one');
  private readonly why = viewChild.required<Dialog>('why');
  protected readonly shifts = computed(() => this.all().filter((s) => s.day === this.on()));
  protected readonly reject = inject(NonNullableFormBuilder).group({ reason: ['', Validators.required] });
  protected readonly state = new FormState(this.reject);
  protected readonly busy = signal(false);
  protected readonly failed = signal('');

  open(): void {
    this.failed.set('');
    this.one().open();
  }
  protected ask(): void {
    this.reject.reset();
    this.state.reset();
    this.why().open();
  }
  protected async send(): Promise<void> {
    const p = this.person();
    if (!p || (await this.state.submit(() => this.api.rejectDay(p.id, this.on(), this.reject.getRawValue().reason))) === undefined) return;
    this.why().close();
    this.done();
  }
  protected async accept(): Promise<void> {
    const p = this.person();
    if (!p) return;
    this.busy.set(true);
    this.failed.set('');
    await this.api.rejectDay(p.id, this.on(), null).then(() => this.done(), (e: Error) => this.failed.set(e.message));
    this.busy.set(false);
  }
  private done(): void {
    this.notices.saved();
    this.changed.emit();
  }
}
