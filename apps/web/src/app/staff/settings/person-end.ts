import { ChangeDetectionStrategy, Component, inject, output, signal, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import type { Person } from '@rivecore/contracts';
import { Alert, Dialog } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { injectNotices } from './shared';

export type PersonStep = 'inactive' | 'active' | 'delete';
const WORDS: Record<PersonStep, { title: string; text: string; button: string }> = {
  inactive: { title: 'staff.person.inactiveTitle', text: 'staff.person.inactiveText', button: 'staff.person.makeInactive' },
  active: { title: 'staff.person.activeTitle', text: 'staff.person.activeText', button: 'staff.person.makeActive' },
  delete: { title: 'staff.person.deleteTitle', text: 'staff.person.deleteText', button: 'staff.person.delete' },
};

/** Asks, then makes somebody inactive or active again, or deletes them. */
@Component({
  selector: 'rc-person-end',
  imports: [Alert, Dialog, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog #dialog [heading]="words().title | t: { name: who()?.fullName ?? '' }">
      <div class="rc-stack">
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <p>{{ words().text | t }}</p>
      </div>
      <ng-container rcDialogActions>
        <button type="button" class="rc-btn" (click)="dialog.close()">{{ 'staff.cancel' | t }}</button>
        <button type="button" class="rc-btn" [class.rc-btn-primary]="step() === 'active'" [class.rc-btn-danger]="step() !== 'active'" [disabled]="state.busy()" [attr.aria-busy]="state.busy()" (click)="go()">{{ words().button | t }}</button>
      </ng-container>
    </rc-dialog>
  `,
})
export class PersonEnd {
  readonly done = output<PersonStep>();
  protected readonly who = signal<Person | null>(null);
  protected readonly step = signal<PersonStep>('inactive');
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected words = () => WORDS[this.step()];
  private readonly api = inject(ClinicApi);
  private readonly notices = injectNotices();
  private readonly dialog = viewChild.required(Dialog);

  open(who: Person, step: PersonStep): void {
    this.state.reset();
    this.who.set(who);
    this.step.set(step);
    this.dialog().open();
  }
  protected async go(): Promise<void> {
    const p = this.who(), step = this.step();
    if (!p) return;
    const done = await this.state.submit(() => (step === 'delete' ? this.api.deletePerson(p.id, p.version) : this.api.enable(p.id, p.version, step === 'active')));
    if (done === undefined) return;
    this.dialog().close();
    this.notices.saved();
    this.done.emit(step);
  }
}
