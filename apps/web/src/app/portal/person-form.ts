import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { PORTAL_RELATIONS, type PortalMe, type PortalRelation, type Sex } from '@rivecore/contracts';
import { Alert, Field, InputDirective } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { PortalApi } from './portal-api';
import { RELATION } from './portal-text';
import { PortalStore } from './portal.store';

const SEX: { value: Sex; label: string }[] = [
  { value: 'female', label: 'portal.sex.female' }, { value: 'male', label: 'portal.sex.male' }, { value: 'other', label: 'portal.sex.other' }, { value: 'unknown', label: 'portal.sex.unknown' },
];

/** The patient's own details, or those of somebody they look after. */
@Component({
  selector: 'rc-person-form',
  imports: [Alert, Field, InputDirective, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
      @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
      <div class="rc-fields who"><rc-field [label]="store.word('relation', 'portal.person.relation')" [required]="true"><select rcInput formControlName="relation">@for (r of relations(); track r) {<option [value]="r">{{ relation[r] | t }}</option>}</select></rc-field>
      <rc-field [label]="store.word('fullName', self() ? 'portal.person.yourName' : 'portal.person.name')" [hint]="'portal.person.nameHint' | t" [error]="state.error('fullName')" [required]="true"><input rcInput type="text" [autocomplete]="self() ? 'name' : 'off'" maxlength="160" formControlName="fullName" /></rc-field></div>
      <div class="rc-fields facts">
        <rc-field [label]="store.word('birth', 'portal.person.birth')" [error]="state.error('birthDate')" [required]="true"><input rcInput type="date" min="1880-01-01" [max]="today" [autocomplete]="self() ? 'bday' : 'off'" formControlName="birthDate" /></rc-field>
        @if (store.clinic()?.questions?.sex) {<rc-field [label]="store.word('sex', 'portal.person.sex')" [error]="state.error('sex')" [required]="true"><select rcInput formControlName="sex"><option value="">{{ 'portal.person.choose' | t }}</option>@for (s of sexes; track s.value) {<option [value]="s.value">{{ s.label | t }}</option>}</select></rc-field>}
        @if (self() || !me().phone) {<rc-field [label]="store.word('phone', 'portal.person.phone')" [hint]="'portal.person.phoneHint' | t" [error]="state.error('phone')" [required]="true"><input rcInput type="tel" autocomplete="tel" maxlength="40" formControlName="phone" /></rc-field>}
      </div>
      @if (!self() && !me().fullName) {<rc-field [label]="'portal.person.yourName' | t" [error]="state.error('holderName')" [required]="true"><input rcInput type="text" autocomplete="name" maxlength="160" formControlName="holderName" /></rc-field>}
      <div class="rc-row"><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'portal.person.save' | t }}</button><ng-content /></div>
    </form>
  `,
  styles: `.rc-stack { gap: var(--rc-space-3); } .rc-fields { grid-template-columns: repeat(auto-fit, minmax(min(100%, 8.5rem), 1fr)); gap: var(--rc-space-3); } .who { grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); } @media (max-width: 600px) { .facts > :nth-child(3) { grid-column: 1 / -1; } } .rc-btn-primary { flex: var(--save-flex, none); }`,
})
export class PersonForm {
  readonly me = input.required<PortalMe>();
  readonly branchId = input<string | null>(null);
  readonly saved = output<string>();
  private readonly api = inject(PortalApi);
  protected readonly store = inject(PortalStore);
  protected readonly relation = RELATION;
  protected readonly sexes = SEX;
  protected readonly today = new Date().toLocaleDateString('en-CA');
  protected readonly form = inject(NonNullableFormBuilder).group({
    relation: ['self' as PortalRelation], fullName: ['', [Validators.required, Validators.pattern(/\S/)]], sex: ['' as Sex | '', Validators.required], birthDate: ['', Validators.required],
    phone: ['', [Validators.required, Validators.minLength(5)]], holderName: ['', Validators.required],
  });
  protected readonly state = new FormState(this.form);
  private readonly chosen = toSignal(this.form.controls.relation.valueChanges, { initialValue: this.form.controls.relation.value });
  protected readonly self = computed(() => this.chosen() === 'self');
  /** One is only once oneself. */
  protected readonly relations = computed(() => PORTAL_RELATIONS.filter((r) => r !== 'self' || !this.me().people.some((p) => p.relation === 'self')));

  constructor() {
    if (!this.store.clinic()?.questions.sex) this.form.controls.sex.setValue('unknown'); // the clinic does not ask
    effect(() => {
      if (!this.relations().includes(this.form.controls.relation.value)) this.form.controls.relation.setValue(this.relations()[0]);
    });
    effect(() => {
      const { phone, holderName } = this.form.controls, me = this.me(), self = this.self();
      if (me.phone && !phone.value) phone.setValue(me.phone);
      if (self || me.fullName) holderName.disable();
      else holderName.enable();
      if (self || !me.phone) phone.enable();
      else phone.disable();
    });
  }
  protected async save(): Promise<void> {
    const v = this.form.getRawValue();
    const id = await this.state.submit(() => this.api.addPerson({ ...v, sex: v.sex as Sex, fullName: v.fullName.trim(), phone: v.phone || null, holderName: v.holderName || null, branchId: this.branchId() }));
    if (id) this.saved.emit(id);
  }
}
