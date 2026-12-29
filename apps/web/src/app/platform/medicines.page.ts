import { ChangeDetectionStrategy, Component, effect, inject, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { MedicinePage } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, TableCards } from '@rivecore/ui';
import { FormState, I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { PlatformApi } from './platform-api';

type Medicine = MedicinePage['items'][number];
const codeOf = (...parts: string[]) => parts.join('-').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);

/** The medicines every clinic can choose from. Allergy groups decide who is warned: a pharmacist checks them. */
@Component({
  selector: 'rc-medicines-page',
  imports: [Alert, Dialog, Field, Icon, InputDirective, ReactiveFormsModule, RouterLink, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'platform.medicines.title' | t }}</h1><div class="rc-row"><a class="rc-btn" routerLink="/platform/catalogue">{{ 'platform.kinds.title' | t }}</a>
      @if (api.isSuperAdmin()) {<button type="button" class="rc-btn rc-btn-primary" (click)="edit(null)"><rc-icon name="plus" />{{ 'platform.medicines.add' | t }}</button>}</div></div>
    <div class="rc-stack">
      <rc-field class="find" [label]="'platform.medicines.search' | t"><input rcInput type="search" autocomplete="off" (input)="type($any($event.target).value)" /></rc-field>
      @if (failed()) {<rc-alert>{{ failed() }}</rc-alert>}
      <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.medicines.title' | t" [attr.aria-busy]="busy()"><table class="rc-table">
        <thead><tr><th scope="col">{{ 'platform.medicines.name' | t }}</th><th scope="col">{{ 'platform.medicines.strength' | t }}</th><th scope="col">{{ 'platform.medicines.form' | t }}</th><th scope="col">{{ 'platform.medicines.groups' | t }}</th>@if (api.isSuperAdmin()) {<th scope="col">{{ 'platform.action' | t }}</th>}</tr></thead>
        <tbody>@for (m of rows(); track m.code) {<tr><th scope="row">{{ m.genericName }} @if (!m.isActive) {<span class="rc-badge">{{ 'platform.plans.notOffered' | t }}</span>}</th><td>{{ m.strength }}</td><td>{{ m.form }}</td><td>{{ m.allergyGroups.join(', ') }}</td>
          @if (api.isSuperAdmin()) {<td><button type="button" class="rc-btn" [attr.aria-label]="'platform.editLabel' | t: { name: m.genericName + ' ' + (m.strength ?? '') + ' ' + m.form }" (click)="edit(m)">{{ 'platform.edit' | t }}</button></td>}</tr>}
        @empty {<tr><td [attr.colspan]="api.isSuperAdmin() ? 5 : 4">{{ (busy() ? 'app.loading' : 'platform.medicines.none') | t }}</td></tr>}</tbody></table></div>
      @if (next()) {<div><button type="button" class="rc-btn" [disabled]="busy()" (click)="load(q(), next())">{{ 'platform.more' | t }}</button></div>}
    </div>
    <rc-dialog [heading]="(editing() ? 'platform.medicines.edit' : 'platform.medicines.add') | t">
      <form id="medicine-form" class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <rc-field [label]="'platform.medicines.name' | t" [error]="state.error('genericName')" [required]="true"><input rcInput formControlName="genericName" autocomplete="off" /></rc-field>
        <div class="rc-fields"><rc-field [label]="'platform.medicines.strength' | t" [error]="state.error('strength')"><input rcInput formControlName="strength" autocomplete="off" /></rc-field>
          <rc-field [label]="'platform.medicines.form' | t" [error]="state.error('form')" [required]="true"><input rcInput formControlName="form" autocomplete="off" /></rc-field></div>
        <fieldset class="rc-group"><legend>{{ 'platform.medicines.groups' | t }}</legend><p class="rc-muted">{{ 'platform.medicines.groupsText' | t }}</p>
          <div class="rc-fields">@for (g of groups(); track g) {<label class="rc-check"><input type="checkbox" [checked]="form.controls.allergyGroups.value.includes(g)" (change)="toggle(g)" />{{ g }}</label>}</div></fieldset>
        <label class="rc-check"><input type="checkbox" formControlName="prescriptionOnly" />{{ 'platform.medicines.rx' | t }}</label>
        <label class="rc-check"><input type="checkbox" formControlName="isActive" />{{ 'platform.medicines.offered' | t }}</label>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'platform.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="medicine-form" class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'platform.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `.find { max-inline-size: 28rem; }`,
})
export default class MedicinesPage {
  protected readonly api = inject(PlatformApi);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly q = signal('');
  protected readonly rows = signal<Medicine[]>([]);
  protected readonly groups = signal<string[]>([]);
  protected readonly next = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly failed = signal('');
  private timer?: ReturnType<typeof setTimeout>;
  private latest = 0;
  protected readonly editing = signal<Medicine | null>(null);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly form = inject(NonNullableFormBuilder).group({ genericName: ['', [Validators.required, Validators.minLength(2)]], strength: [''], form: ['', [Validators.required, Validators.minLength(2)]], allergyGroups: [[] as string[]], prescriptionOnly: [true], isActive: [true] });
  protected readonly state = new FormState(this.form);

  constructor() {
    effect(() => void this.load(this.q(), null));
  }
  protected type(text: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.q.set(text.trim()), 250);
  }
  protected async load(q: string, cursor: string | null): Promise<void> {
    const mine = ++this.latest;
    this.busy.set(true);
    this.failed.set('');
    try {
      const page = await this.api.medicines(q, cursor ?? undefined);
      if (mine !== this.latest) return;
      this.rows.update((all) => (cursor ? [...all, ...page.items] : page.items));
      this.next.set(page.nextCursor);
      this.groups.set(page.groups);
    } catch (e) {
      if (mine === this.latest) this.failed.set((e as Error).message);
    } finally {
      if (mine === this.latest) this.busy.set(false);
    }
  }
  protected toggle(group: string): void {
    const c = this.form.controls.allergyGroups;
    c.setValue(c.value.includes(group) ? c.value.filter((g) => g !== group) : [...c.value, group]);
  }
  protected edit(m: Medicine | null): void {
    this.editing.set(m);
    this.form.reset(m ? { genericName: m.genericName, strength: m.strength ?? '', form: m.form, allergyGroups: m.allergyGroups, prescriptionOnly: m.prescriptionOnly, isActive: m.isActive } : undefined);
    this.state.reset();
    this.dialog().open();
  }
  protected async save(): Promise<void> {
    const { strength, ...rest } = this.form.getRawValue();
    if ((await this.state.submit(() => this.api.saveMedicine(this.editing(), codeOf(rest.genericName, strength, rest.form), { ...rest, strength: strength.trim() || null }))) === undefined) return;
    this.dialog().close();
    this.toasts.success(this.i18n.t('platform.saved'));
    void this.load(this.q(), null);
  }
}
