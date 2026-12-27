import { ChangeDetectionStrategy, Component, computed, inject, input, output, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { PlanAction, TreatmentPlan } from '@rivecore/contracts';
import { Alert, Dialog, Field, InputDirective } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { DentalApi } from '../dental-api';
import { injectSaved, orNull } from '../forms';
import { PatientApi } from '../patient-api';
import { PatientStore } from '../patients/patient.store';
import { PLAN_STATUS } from './dental-text';
import { PlanItems } from './plan-items';

type Asked = 'accept' | 'decline' | 'stop' | 'void';
const ASK: Record<Asked, { title: string; text: string; button: string; danger: boolean }> = {
  accept: { title: 'staff.plan.acceptTitle', text: 'staff.plan.acceptText', button: 'staff.plan.accept', danger: false }, decline: { title: 'staff.plan.declineTitle', text: 'staff.plan.declineText', button: 'staff.plan.decline', danger: false },
  stop: { title: 'staff.plan.stopTitle', text: 'staff.plan.stopText', button: 'staff.plan.stop', danger: true }, void: { title: 'staff.plan.voidTitle', text: 'staff.plan.voidText', button: 'staff.plan.void', danger: true },
};

/** One treatment plan and what can be done with it next. */
@Component({
  selector: 'rc-plan-card',
  imports: [Alert, DayPipe, Dialog, Field, InputDirective, PlanItems, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'group', '[attr.aria-label]': 'plan().name' },
  template: `
    @let p = plan();
    <details [open]="open()"><summary><strong>{{ p.name }}</strong><span class="rc-badge {{ status().badge }}">{{ status().label | t }}</span><span class="rc-muted">{{ p.day | day }}@if (p.practitioner) {, {{ p.practitioner }}}</span></summary>
      <div class="rc-stack">
        @if (moving.summary()) {<rc-alert [requestId]="moving.requestId()">{{ moving.summary() }}</rc-alert>}
        @if (p.replacesId && (p.status === 'draft' || p.status === 'presented')) {<p class="rc-muted">{{ 'staff.plan.newVersion' | t }}</p>}
        @if (p.note) {<p class="lines">{{ p.note }}</p>}
        <rc-plan-items [plan]="p" [progress]="p.status !== 'draft' && p.status !== 'presented' && p.status !== 'declined'" />
        @if (p.presentedOn) {<p class="rc-muted">{{ 'staff.plan.presentedOn' | t: { day: (p.presentedOn | day) } }}
          @if (p.decidedOn && p.status !== 'declined') {<br />{{ 'staff.plan.agreedOn' | t: { day: (p.decidedOn | day), name: p.decidedBy ?? '' } }}@if (p.document) { ({{ p.document.title }})}}
          @if (p.endedOn) {<br />{{ status().label | t }}, {{ p.endedOn | day }}@if (p.endReason) {: {{ p.endReason }}}}</p>}
        <div class="rc-row">
          @if (p.status !== 'draft') {<a class="rc-btn" [routerLink]="['/patients', p.patientId, 'plans', p.id, 'print']">{{ 'staff.plan.print' | t }}</a>}
          @if (writes()) {
            @switch (p.status) {
              @case ('draft') {
                <button type="button" class="rc-btn rc-btn-primary" [disabled]="moving.busy()" (click)="move('present')">{{ 'staff.plan.present' | t }}</button><a class="rc-btn" [routerLink]="['/patients', p.patientId, 'dental', 'plan', p.id]">{{ 'staff.plan.change' | t }}</a>
                <button type="button" class="rc-btn rc-btn-danger" (click)="ask('void')">{{ 'staff.plan.void' | t }}</button>
              }
              @case ('presented') {
                <button type="button" class="rc-btn rc-btn-primary" (click)="ask('accept')">{{ 'staff.plan.accept' | t }}</button><button type="button" class="rc-btn" (click)="ask('decline')">{{ 'staff.plan.decline' | t }}</button>
                <button type="button" class="rc-btn" [disabled]="moving.busy()" (click)="move('reopen')">{{ 'staff.plan.reopen' | t }}</button>
              }
              @case ('accepted') {<button type="button" class="rc-btn" [disabled]="moving.busy()" (click)="move('revise')">{{ 'staff.plan.revise' | t }}</button><button type="button" class="rc-btn rc-btn-danger" (click)="ask('stop')">{{ 'staff.plan.stop' | t }}</button>}
              @case ('in_progress') {<button type="button" class="rc-btn" [disabled]="moving.busy()" (click)="move('revise')">{{ 'staff.plan.revise' | t }}</button><button type="button" class="rc-btn rc-btn-danger" (click)="ask('stop')">{{ 'staff.plan.stop' | t }}</button>}
            }
          }
        </div>
      </div>
    </details>
    <rc-dialog #dialog [heading]="words().title | t">
      <form class="rc-stack" [id]="'plan-' + p.id" [formGroup]="form" (ngSubmit)="answer()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <p>{{ words().text | t }}</p>
        @if (asked() === 'accept') {
          <rc-field [label]="'staff.plan.agreedBy' | t" [hint]="'staff.plan.agreedByHint' | t" [error]="state.error('by')" [required]="true"><input rcInput formControlName="by" maxlength="160" autocomplete="off" /></rc-field>
          <rc-field [label]="'staff.plan.signedForm' | t" [hint]="'staff.plan.signedFormHint' | t"><select rcInput formControlName="documentId"><option value="">{{ 'staff.plan.noForm' | t }}</option>@for (d of papers(); track d.id) {<option [value]="d.id">{{ d.title }}</option>}</select></rc-field>
        }
        @if (asked() === 'decline' || asked() === 'stop') {<rc-field [label]="'staff.plan.reason' | t" [error]="state.error('reason')" [required]="asked() === 'stop'"><input rcInput formControlName="reason" maxlength="300" autocomplete="off" /></rc-field>}
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" class="rc-btn" [class.rc-btn-primary]="!words().danger" [class.rc-btn-danger]="words().danger" [attr.form]="'plan-' + p.id" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ words().button | t }}</button>
    </rc-dialog>
  `,
  styles: `
    :host { display: block; padding: var(--rc-space-3) var(--rc-space-4); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); }
    summary { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-1) var(--rc-space-3); min-block-size: var(--rc-target); cursor: pointer; overflow-wrap: anywhere; } .rc-row { gap: var(--rc-space-2); } .lines { white-space: pre-line; overflow-wrap: anywhere; }
  `,
})
export class PlanCard {
  readonly plan = input.required<TreatmentPlan>();
  readonly writes = input(false);
  readonly changed = output();
  private readonly api = inject(DentalApi);
  private readonly files = inject(PatientApi);
  private readonly patient = inject(PatientStore);
  private readonly router = inject(Router);
  private readonly notices = injectSaved();
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly status = computed(() => PLAN_STATUS[this.plan().status]);
  protected readonly open = computed(() => ['draft', 'presented', 'accepted', 'in_progress'].includes(this.plan().status));
  protected readonly moving = new FormState(this.fb.group({}));

  protected async move(action: PlanAction): Promise<void> {
    const p = this.plan(), next = await this.moving.submit(() => this.api.movePlan(p.id, { version: p.version, action }));
    if (next && action === 'revise') return void this.router.navigate(['/patients', p.patientId, 'dental', 'plan', next.id]);
    if (next) this.notices.saved();
    this.changed.emit(); // also when it failed: the plan may have changed
  }

  // ---- What needs an answer first
  private readonly dialog = viewChild.required(Dialog);
  protected readonly asked = signal<Asked>('accept');
  protected readonly words = computed(() => ASK[this.asked()]);
  protected readonly form = this.fb.group({ by: [''], reason: [''], documentId: [''] });
  protected readonly state = new FormState(this.form);
  private readonly wanted = signal(0);
  private readonly documents = resource({ params: () => this.wanted() || undefined, loader: () => this.files.documents(this.plan().patientId) });
  protected readonly papers = computed(() => (this.documents.hasValue() ? this.documents.value().filter((d) => d.category === 'consent') : []));

  protected ask(action: Asked): void {
    this.asked.set(action);
    this.form.reset({ by: action === 'accept' ? (this.patient.patient()?.fullName ?? '') : '' });
    this.form.controls.by.setValidators(action === 'accept' ? Validators.required : null);
    this.form.controls.reason.setValidators(action === 'stop' ? Validators.required : null);
    this.form.controls.by.updateValueAndValidity();
    this.form.controls.reason.updateValueAndValidity();
    this.state.reset();
    if (action === 'accept') this.wanted.update((n) => n + 1);
    this.dialog().open();
  }
  protected async answer(): Promise<void> {
    const p = this.plan(), { by, reason, documentId } = this.form.getRawValue();
    if (!(await this.state.submit(() => this.api.movePlan(p.id, { version: p.version, action: this.asked(), by: orNull(by), reason: orNull(reason), documentId: orNull(documentId) })))) return;
    this.dialog().close();
    this.notices.saved();
    this.changed.emit();
  }
}
