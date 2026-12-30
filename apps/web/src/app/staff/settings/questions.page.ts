import { ChangeDetectionStrategy, Component, computed, effect, inject, resource, signal } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { type BookingQuestion, type BookingQuestions, type BookingStep, MAX_OPTIONS, MAX_QUESTION_STEPS, MAX_QUESTIONS, QUESTION_KINDS, type QuestionKind } from '@rivecore/contracts';
import { Alert, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { injectNotices } from './shared';

const KIND: Record<QuestionKind, string> = { text: 'staff.questions.text', long: 'staff.questions.long', yes_no: 'staff.questions.yesNo', choice: 'staff.questions.choice' };
const moved = <T>(all: readonly T[], i: number, by: number): T[] => { const next = [...all]; [next[i], next[i + by]] = [next[i + by], next[i]]; return next; };

/** What patients are asked when they book online (docs 5.3): the clinic's own steps between "patient" and "confirm". */
@Component({
  selector: 'rc-questions-page',
  imports: [Alert, Field, Icon, InputDirective, LoadState, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1 class="rc-page-title">{{ 'staff.questions.title' | t }}</h1>
    <rc-load-state [of]="settings" />
    @if (now(); as q) {
      <fieldset class="rc-stack plain" [disabled]="store.readOnly()">
        <p>{{ 'staff.questions.intro' | t }} <a routerLink="/settings/portal">{{ 'staff.portal.title' | t }}</a></p>
        <ol class="flow" [attr.aria-label]="'staff.questions.order' | t">@for (s of flow(); track $index) {<li [class.own]="s.own">{{ s.name }}</li>}</ol>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <section class="rc-card"><label class="rc-check"><input type="checkbox" [checked]="q.practitioner" (change)="change({ practitioner: $any($event.target).checked })" />{{ 'staff.questions.practitioner' | t }}</label>
          <label class="rc-check"><input type="checkbox" [checked]="q.note" (change)="change({ note: $any($event.target).checked })" />{{ 'staff.questions.note' | t }}</label></section>
        @for (s of q.steps; track $index; let i = $index) {
          <section class="rc-card rc-stack" [attr.aria-label]="'staff.questions.step' | t: { n: i + 1 }">
            <div class="top"><rc-field [label]="'staff.questions.stepTitle' | t" [hint]="'staff.questions.stepHint' | t" [error]="tried() && s.title.trim().length < 2 ? ('error.required' | t) : ''" [required]="true"><input rcInput #title maxlength="30" [value]="s.title" autocomplete="off" (input)="step(i, { title: title.value })" /></rc-field>
              <div class="rc-row tools"><button type="button" class="rc-btn rc-btn-icon up" [disabled]="i === 0" [attr.aria-label]="'staff.questions.earlier' | t: { name: s.title }" (click)="change({ steps: moved(q.steps, i, -1) })"><rc-icon name="chevron" /></button>
                <button type="button" class="rc-btn rc-btn-icon" [disabled]="i === q.steps.length - 1" [attr.aria-label]="'staff.questions.later' | t: { name: s.title }" (click)="change({ steps: moved(q.steps, i, 1) })"><rc-icon name="chevron" /></button>
                <button type="button" class="rc-btn rc-btn-icon rc-btn-danger" [attr.aria-label]="'staff.questions.remove' | t: { name: s.title }" (click)="change({ steps: without(q.steps, i) })"><rc-icon name="trash" /></button></div></div>
            <ul>@for (x of s.questions; track x.id; let j = $index) {
              <li><div class="rc-fields"><rc-field [label]="'staff.questions.question' | t" [error]="tried() && x.label.trim().length < 2 ? ('error.required' | t) : ''" [required]="true"><input rcInput #label maxlength="150" [value]="x.label" autocomplete="off" (input)="question(i, j, { label: label.value })" /></rc-field>
                <rc-field [label]="'staff.questions.kind' | t"><select rcInput #kind (change)="question(i, j, { kind: $any(kind.value) })">@for (k of kinds; track k) {<option [value]="k" [selected]="k === x.kind">{{ kindLabel[k] | t }}</option>}</select></rc-field>
                @if (x.kind === 'choice') {<rc-field [label]="'staff.questions.options' | t" [hint]="'staff.questions.optionsHint' | t: { n: maxOptions }" [error]="tried() && options(x).length < 2 ? ('staff.questions.twoOptions' | t) : ''" [required]="true"><textarea rcInput #list rows="3" [value]="x.options.join('\\n')" (input)="question(i, j, { options: list.value.split('\\n') })"></textarea></rc-field>}</div>
                <div class="rc-row"><label class="rc-check"><input type="checkbox" [checked]="x.required" (change)="question(i, j, { required: $any($event.target).checked })" />{{ 'staff.questions.required' | t }}</label>
                  <span class="tools"><button type="button" class="rc-btn rc-btn-icon up" [disabled]="j === 0" [attr.aria-label]="'staff.questions.earlier' | t: { name: x.label }" (click)="step(i, { questions: moved(s.questions, j, -1) })"><rc-icon name="chevron" /></button>
                    <button type="button" class="rc-btn rc-btn-icon" [disabled]="j === s.questions.length - 1" [attr.aria-label]="'staff.questions.later' | t: { name: x.label }" (click)="step(i, { questions: moved(s.questions, j, 1) })"><rc-icon name="chevron" /></button>
                    <button type="button" class="rc-btn rc-btn-icon rc-btn-danger" [disabled]="s.questions.length === 1" [attr.aria-label]="'staff.questions.remove' | t: { name: x.label }" (click)="step(i, { questions: without(s.questions, j) })"><rc-icon name="trash" /></button></span></div></li>}</ul>
            @if (s.questions.length < maxQuestions) {<div><button type="button" class="rc-btn" (click)="step(i, { questions: [...s.questions, empty()] })"><rc-icon name="plus" />{{ 'staff.questions.add' | t }}</button></div>}
          </section>
        }
        <div class="rc-row">@if (q.steps.length < maxSteps) {<button type="button" class="rc-btn" (click)="change({ steps: [...q.steps, { title: '', questions: [empty()] }] })"><rc-icon name="plus" />{{ 'staff.questions.addStep' | t }}</button>}
          <button type="button" class="rc-btn rc-btn-primary" [disabled]="state.busy() || !dirty()" [attr.aria-busy]="state.busy()" (click)="save()">{{ 'staff.save' | t }}</button></div>
      </fieldset>
    }
  `,
  styles: `
    p { margin: 0; } .plain { margin: 0; padding: 0; border: 0; min-inline-size: 0; } ul { display: grid; gap: var(--rc-space-4); margin: 0; padding: 0; list-style: none; } li { min-inline-size: 0; } ul > li { display: grid; gap: var(--rc-space-3); padding-block-start: var(--rc-space-4); border-block-start: 1px solid var(--rc-border); }
    .top { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: var(--rc-space-3); } .top rc-field { flex: 1 1 16rem; } .tools { display: inline-flex; gap: var(--rc-space-2); margin-inline-start: auto; } .up rc-icon { rotate: 180deg; }
    .flow { display: flex; flex-wrap: wrap; gap: var(--rc-space-2) var(--rc-space-6); margin: 0; padding: 0; list-style: none; counter-reset: n; } .flow li { position: relative; padding: var(--rc-space-1) var(--rc-space-3); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-pill); background: var(--rc-surface-raised); color: var(--rc-text-muted); counter-increment: n; } .flow li::before { content: counter(n) '. '; } .flow li + li::after { content: ''; position: absolute; inset-block-start: 50%; inset-inline-end: 100%; inline-size: var(--rc-space-6); border-block-start: 2px solid var(--rc-border-strong); } .flow .own { border-color: var(--rc-brand); background: var(--rc-brand-soft); color: var(--rc-brand-strong); font-weight: 600; }
  `,
})
export default class QuestionsPage {
  private readonly api = inject(ClinicApi);
  private readonly notices = injectNotices();
  private readonly i18n = inject(I18n);
  protected readonly store = inject(ClinicStore);
  protected readonly maxSteps = MAX_QUESTION_STEPS;
  protected readonly maxQuestions = MAX_QUESTIONS;
  protected readonly maxOptions = MAX_OPTIONS;
  protected readonly kinds = QUESTION_KINDS;
  protected readonly kindLabel = KIND;
  protected readonly moved = moved;
  protected readonly settings = resource({ loader: () => this.api.settings() });
  protected readonly now = signal<BookingQuestions | null>(null);
  protected readonly dirty = signal(false);
  protected readonly tried = signal(false);
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly flow = computed(() => [
    ...['service', 'time', 'patient'].map((k) => ({ name: this.name(k), own: false })), ...(this.now()?.steps ?? []).map((s) => ({ name: s.title || this.i18n.t('staff.questions.untitled'), own: true })), { name: this.name('confirm'), own: false },
  ]);
  private name = (k: string) => this.i18n.t(({ service: 'staff.questions.flowService', time: 'staff.questions.flowTime', patient: 'staff.questions.flowPatient', confirm: 'staff.questions.flowConfirm' } as Record<string, string>)[k]);

  constructor() {
    protectUnsaved(() => this.dirty());
    effect(() => {
      if (this.settings.hasValue() && !this.dirty()) this.now.set(this.settings.value().questions);
    });
  }
  /** Never changes afterwards, so an answer finds its question. */
  protected empty = (): BookingQuestion => ({ id: `q${crypto.randomUUID().replaceAll('-', '').slice(0, 10)}`, label: '', kind: 'text', options: [], required: false });
  protected without = <T>(all: readonly T[], i: number): T[] => all.filter((_, x) => x !== i);
  protected options = (q: BookingQuestion) => [...new Set(q.options.map((o) => o.trim()).filter(Boolean))].slice(0, MAX_OPTIONS);
  protected change(part: Partial<BookingQuestions>): void {
    this.now.update((q) => q && { ...q, ...part });
    this.dirty.set(true);
  }
  protected step(i: number, part: Partial<BookingStep>): void {
    this.change({ steps: (this.now()?.steps ?? []).map((s, x) => (x === i ? { ...s, ...part } : s)) });
  }
  protected question(i: number, j: number, part: Partial<BookingQuestion>): void {
    this.step(i, { questions: (this.now()?.steps[i].questions ?? []).map((q, x) => (x === j ? { ...q, ...part } : q)) });
  }
  protected async save(): Promise<void> {
    const q = this.now(), version = this.settings.value()?.version;
    if (!q || !version) return;
    this.tried.set(true);
    const steps = q.steps.map((s) => ({ ...s, questions: s.questions.map((x) => ({ ...x, options: x.kind === 'choice' ? this.options(x) : [] })) }));
    if (steps.some((s) => s.title.trim().length < 2 || s.questions.some((x) => x.label.trim().length < 2 || (x.kind === 'choice' && x.options.length < 2)))) return void this.state.summary.set(this.i18n.t('error.fields'));
    if (!(await this.state.submit(() => this.api.saveSettings('questions', version, { ...q, steps })))) return;
    this.dirty.set(false);
    this.tried.set(false);
    this.notices.saved();
    this.settings.reload();
  }
}
