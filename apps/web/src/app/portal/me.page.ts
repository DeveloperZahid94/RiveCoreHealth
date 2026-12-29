import { ChangeDetectionStrategy, Component, effect, inject, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, PatientAuth, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PersonForm } from './person-form';
import { PortalApi } from './portal-api';
import { DayPipe, RELATION } from './portal-text';

/** The account: how to reach the patient, who else is looked after here, and where it is signed in. */
@Component({
  selector: 'rc-portal-me-page',
  imports: [Alert, DayPipe, Dialog, Field, Icon, InputDirective, LoadState, PersonForm, ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'portal.nav.me' | t }}</h1>
    <rc-load-state [of]="me" />
    @if (me.hasValue()) {
      @let m = me.value();
      <div class="rc-stack">
        <section class="rc-card rc-stack" aria-labelledby="people"><h2 id="people">{{ 'portal.me.people' | t }}</h2>
          <ul>@for (p of m.people; track p.patientId) {<li><span><strong>{{ p.fullName }}</strong><br /><span class="rc-muted">{{ relation[p.relation] | t }}, {{ p.birthDate | day: 'short' }}</span></span>
            @if (!p.verified) {<span class="rc-badge rc-badge-warning"><rc-icon name="clock" />{{ 'portal.me.unverified' | t }}</span>}</li>} @empty {<li class="rc-muted">{{ 'portal.me.nobody' | t }}</li>}</ul>
          @if (adding()) {<rc-person-form [me]="m" (saved)="added()"><button type="button" class="rc-btn" (click)="adding.set(false)">{{ 'portal.back' | t }}</button></rc-person-form>}
          @else {<div><button type="button" class="rc-btn" (click)="adding.set(true)"><rc-icon name="plus" />{{ 'portal.me.add' | t }}</button></div>}
        </section>
        @if (m.people.length) {
          <form class="rc-card rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
            <h2>{{ 'portal.me.contact' | t }}</h2>
            @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
            <p>{{ 'portal.me.email' | t }}<br /><strong>{{ m.email }}</strong></p>
            <rc-field [label]="'portal.person.phone' | t" [error]="state.error('phone')" [required]="true"><input rcInput type="tel" autocomplete="tel" maxlength="40" formControlName="phone" /></rc-field>
            <rc-field [label]="'portal.me.address' | t" [error]="state.error('address')"><textarea rcInput rows="3" autocomplete="street-address" maxlength="500" formControlName="address"></textarea></rc-field>
            <div><label class="rc-check"><input type="checkbox" formControlName="wantsReminders" />{{ 'portal.me.reminders' | t }}</label>
              <label class="rc-check"><input type="checkbox" formControlName="wantsRecalls" />{{ 'portal.me.recalls' | t }}</label>
              @if (m.whatsapp) {<label class="rc-check"><input type="checkbox" formControlName="wantsWhatsapp" />{{ 'portal.me.whatsapp' | t }}</label>}</div>
            <div><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'portal.me.save' | t }}</button></div>
          </form>
        }
        <section class="rc-card rc-stack" aria-labelledby="devices"><h2 id="devices">{{ 'portal.me.signedIn' | t }}</h2>
          <p class="rc-muted">{{ 'portal.me.signedInText' | t }}</p>
          <div class="rc-row"><button type="button" class="rc-btn" [disabled]="leaving()" (click)="out(false)"><rc-icon name="signOut" />{{ 'app.signOut' | t }}</button>
            <button type="button" class="rc-btn rc-btn-danger" [disabled]="leaving()" (click)="dialog.open()">{{ 'portal.me.everywhere' | t }}</button></div></section>
      </div>
    }
    <rc-dialog #dialog [heading]="'portal.me.everywhere' | t"><p>{{ 'portal.me.everywhereText' | t }}</p>
      <ng-container rcDialogActions><button type="button" class="rc-btn" (click)="dialog.close()">{{ 'portal.back' | t }}</button><button type="button" class="rc-btn rc-btn-danger" (click)="out(true)">{{ 'portal.me.everywhere' | t }}</button></ng-container></rc-dialog>
  `,
  styles: `ul { margin: 0; padding: 0; list-style: none; } li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--rc-space-2); padding-block: var(--rc-space-3); } li + li { border-block-start: 1px solid var(--rc-border); } @media (max-width: 600px) { .rc-card { padding: var(--rc-space-4); } }`,
})
export default class MePage {
  private readonly api = inject(PortalApi);
  private readonly auth = inject(PatientAuth);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly relation = RELATION;
  protected readonly me = resource({ loader: () => this.api.me() });
  protected readonly adding = signal(false);
  protected readonly leaving = signal(false);
  private readonly dialog = viewChild.required<Dialog>('dialog');
  protected readonly form = inject(NonNullableFormBuilder).group({ phone: ['', [Validators.required, Validators.minLength(5)]], address: [''], wantsReminders: [true], wantsRecalls: [true], wantsWhatsapp: [false] });
  protected readonly state = new FormState(this.form);

  constructor() {
    effect(() => {
      if (!this.me.hasValue() || this.form.dirty) return;
      const { phone, address, wantsReminders, wantsRecalls, wantsWhatsapp } = this.me.value();
      this.form.reset({ phone: phone ?? '', address: address ?? '', wantsReminders, wantsRecalls, wantsWhatsapp });
    });
  }
  protected added(): void {
    this.adding.set(false);
    this.me.reload();
  }
  protected async save(): Promise<void> {
    const v = this.form.getRawValue();
    if ((await this.state.submit(() => this.api.saveMe({ ...v, address: v.address.trim() || null }))) === undefined) return;
    this.toasts.success(this.i18n.t('portal.me.saved'));
    this.me.reload();
  }
  protected async out(everywhere: boolean): Promise<void> {
    this.dialog().close();
    this.leaving.set(true);
    try {
      if (everywhere) await this.api.endAll();
      await this.auth.signOut();
    } catch (e) {
      this.toasts.error((e as Error).message);
      this.leaving.set(false);
    }
  }
}
