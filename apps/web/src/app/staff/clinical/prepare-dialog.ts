import { ChangeDetectionStrategy, Component, inject, output, resource, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import type { Vitals } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, TranslatePipe } from '@rivecore/web-core';
import { ClinicalApi } from '../clinical-api';
import { ClinicStore } from '../clinic.store';
import { injectSaved, orNull } from '../forms';
import { vitalsRead } from './clinical-text';
import en from './en.json';
import { measured, measureForm, MeasureFields } from './measure-fields';

/** What is asked and measured before the doctor: reason, allergies, vitals (EM-12). Reception does it without the medical records. */
@Component({
  selector: 'rc-prepare-dialog',
  imports: [Alert, Dialog, Field, Icon, InputDirective, LoadState, MeasureFields, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-dialog [heading]="'staff.prepare.of' | t: { name: name() }" (closed)="ticket.set(undefined)">
      <rc-load-state [of]="data" />
      @if (data.hasValue()) {
        @let d = data.value();
        <form id="prepare-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
          @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
          <div class="top">
            <rc-field [label]="'staff.prepare.reason' | t" [hint]="'staff.prepare.reasonHint' | t" [error]="state.error('reason')"><input rcInput formControlName="reason" maxlength="300" autocomplete="off" /></rc-field>
            <rc-field [label]="'staff.prepare.allergies' | t" [hint]="'staff.prepare.allergiesHint' | t" [error]="state.error('allergies')"><input rcInput formControlName="allergies" maxlength="300" autocomplete="off" /></rc-field>
          </div>
          @if (d.allergies.length) {<div class="rc-row">@for (a of d.allergies; track a.id) {<span class="rc-badge rc-badge-clinical"><rc-icon name="alert" />{{ a.name }}</span>}</div>}
          @else if (!typed()) {<label class="rc-check"><input type="checkbox" formControlName="none" />{{ 'staff.prepare.none' | t }}</label>}
          @for (m of d.vitals; track m.id) {
            <section class="done" [attr.aria-label]="'staff.vitals.title' | t"><p class="rc-muted">{{ m.measured.time }}, {{ m.by }}</p>
              <p class="read">@for (x of read(m); track x.label) {<span>{{ x.label | t }} <strong>{{ x.value }}</strong></span>}</p>
              @if (m.mine || store.can('emr.write')) {<button type="button" class="rc-btn rc-btn-quiet" [attr.aria-label]="'staff.consult.removeLabel' | t: { name: ('staff.vitals.title' | t) + ' ' + m.measured.time }" (click)="remove(m)">{{ 'staff.consult.remove' | t }}</button>}</section>
          }
          <rc-measure-fields [form]="form.controls.vitals" [state]="state" path="vitals" />
        </form>
      }
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ (arrived() ? 'staff.prepare.later' : 'staff.cancel') | t }}</button>
      <button rcDialogActions type="submit" form="prepare-form" class="rc-btn rc-btn-primary" [disabled]="state.busy() || !data.hasValue()" [attr.aria-busy]="state.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `
    p { margin: 0; } .top { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); align-items: start; gap: var(--rc-space-3); }
    .done { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-1) var(--rc-space-4); padding: var(--rc-space-2) var(--rc-space-3); border-radius: var(--rc-radius); background: var(--rc-surface-sunken); }
    .read { display: flex; flex: 1 1 14rem; flex-wrap: wrap; gap: 0 var(--rc-space-4); }
  `,
})
export class PrepareDialog {
  /** Something was saved or taken back. */
  readonly saved = output();
  private readonly api = inject(ClinicalApi);
  private readonly notices = injectSaved();
  protected readonly store = inject(ClinicStore);
  protected readonly read = vitalsRead;
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly name = signal('');
  /** Opened by the check-in itself: it can wait. */
  protected readonly arrived = signal(false);
  protected readonly ticket = signal<string | undefined>(undefined);
  protected readonly data = resource({
    params: () => this.ticket(),
    loader: async ({ params }) => {
      const d = await this.api.preparation(params);
      if (this.form.controls.reason.pristine) this.form.controls.reason.reset(d.reason ?? '');
      if (this.form.controls.none.pristine) this.form.controls.none.reset(d.noKnownAllergies);
      return d;
    },
  });
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({ reason: [''], allergies: [''], none: [false], vitals: measureForm(this.fb) });
  protected readonly state = new FormState(this.form);
  protected readonly typed = toSignal(this.form.controls.allergies.valueChanges, { initialValue: '' });

  constructor() {
    inject(I18n).add(en); // also opened from Today, which does not load it
  }
  open(ticket: { id: string; patient: { fullName: string } }, arrived = false): void {
    this.form.reset();
    this.state.reset();
    this.name.set(ticket.patient.fullName);
    this.arrived.set(arrived);
    this.ticket.set(ticket.id);
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const id = this.ticket(), { reason, allergies, none } = this.form.getRawValue();
    if (!id || !this.data.hasValue()) return;
    const names = allergies.split(',').map((a) => a.trim()).filter(Boolean), before = this.data.value();
    const asked = !before.allergies.length && !names.length && none !== before.noKnownAllergies ? none : null;
    const done = await this.state.submit(async () => {
      await this.api.prepare(id, { reason: orNull(reason), allergies: names.map((name) => ({ name, severity: 'unknown' as const })), noKnownAllergies: asked, vitals: measured(this.form.controls.vitals) });
      return true;
    });
    if (!done) return;
    this.dialog().close();
    this.notices.saved();
    this.saved.emit();
  }
  protected async remove(v: Vitals): Promise<void> {
    await this.api.voidVitals(v.id).then(this.notices.saved, this.notices.failed);
    this.data.reload();
    this.saved.emit();
  }
}
