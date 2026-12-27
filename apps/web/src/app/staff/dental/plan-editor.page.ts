import { ChangeDetectionStrategy, Component, computed, effect, inject, input, resource, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { Service } from '@rivecore/contracts';
import { fromMinor, type Surface, toMinor, toothText } from '@rivecore/domain';
import { Alert, Combobox, type ComboOption, Field, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { BranchStore } from '../branch.store';
import { ClinicApi } from '../clinic-api';
import { DentalApi } from '../dental-api';
import { injectSaved, orNull } from '../forms';
import { AMOUNT, MoneyPipe } from '../money';
import { PatientStore } from '../patients/patient.store';
import { plannedOn } from './dental-text';
import { ToothBoard } from './tooth-board';
import { ToothChoice } from './tooth-choice';

interface Line { key: number; phase: number; serviceId: string; name: string; chartCode: string | null; tooth: number | null; surfaces: readonly Surface[]; quantity: number; price: string; note: string; fromItemId: string | null }
const PHASES = [1, 2, 3, 4, 5, 6, 7, 8, 9];

/** Builds a treatment plan: choose teeth, add a treatment, set the order and the prices. */
@Component({
  selector: 'rc-plan-editor',
  imports: [Alert, Combobox, Field, InputDirective, LoadState, MoneyPipe, ReactiveFormsModule, RouterLink, ToothBoard, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2>{{ (plan() === 'new' ? 'staff.plan.add' : 'staff.plan.changeTitle') | t }}</h2>
    <rc-load-state [of]="data" />
    @if (data.hasValue() && store.patient()) {
      @if (locked()) {<rc-alert kind="warning">{{ 'staff.plan.locked' | t }} <a [routerLink]="back()">{{ 'staff.back' | t }}</a></rc-alert>} @else {
        <form class="rc-stack" [formGroup]="form" (ngSubmit)="save()" novalidate>
          @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
          <rc-field [label]="'staff.plan.name' | t" [error]="state.error('name')" [required]="true"><input rcInput formControlName="name" maxlength="120" autocomplete="off" /></rc-field>
          <section class="rc-card rc-stack">
            <h3>{{ 'staff.plan.addTreatment' | t }}</h3>
            <rc-tooth-board [chart]="data.value()" [birthDate]="store.patient()!.birthDate" [planned]="planned()" [surfaced]="true" [choice]="choice" />
            <div class="rc-fields">
              <rc-combobox [label]="(choice.teeth().length ? 'staff.plan.forTeeth' : 'staff.plan.forMouth') | t" [placeholder]="'staff.plan.search' | t" [search]="find" (picked)="add($any($event))" />
              <rc-field [label]="'staff.plan.phaseFor' | t" [hint]="'staff.plan.phaseHint' | t"><select #next rcInput (change)="phase.set(+next.value)">@for (n of phases; track n) {<option [value]="n" [selected]="n === phase()">{{ 'staff.plan.phaseN' | t: { n } }}</option>}</select></rc-field>
            </div>
          </section>
          @for (g of groups(); track g.phase) {
            <section class="rc-stack"><h3>{{ 'staff.plan.phaseN' | t: { n: g.phase } }}</h3>
              @for (l of g.lines; track l.key) {
                <div class="line" role="group" [attr.aria-label]="words(l)"><strong>{{ words(l) }}</strong>
                  <label>{{ 'staff.plan.phase' | t }}<select #phaseOf class="rc-input short" (change)="edit(l, { phase: +phaseOf.value })">@for (n of phases; track n) {<option [value]="n" [selected]="n === l.phase">{{ n }}</option>}</select></label>
                  @if (l.tooth === null) {<label>{{ 'staff.plan.quantity' | t }}<input #times class="rc-input short" type="number" min="1" max="99" [value]="l.quantity" (change)="edit(l, { quantity: count(times.value) }); times.value = '' + count(times.value)" /></label>}
                  <label>{{ 'staff.plan.price' | t }}<input #price class="rc-input price" inputmode="decimal" autocomplete="off" [value]="l.price" [attr.aria-invalid]="wrong(l) || null" (input)="edit(l, { price: price.value.trim() })" /></label>
                  <label class="wide">{{ 'staff.plan.note' | t }}<input #note class="rc-input" maxlength="300" autocomplete="off" [value]="l.note" (input)="edit(l, { note: note.value })" /></label>
                  <button type="button" class="rc-btn rc-btn-quiet" [attr.aria-label]="('staff.plan.takeOff' | t) + ': ' + words(l)" (click)="remove(l)">{{ 'staff.plan.takeOff' | t }}</button></div>
              }</section>
          } @empty {<p class="rc-muted">{{ 'staff.plan.empty' | t }}</p>}
          @if (tried() && lines().some(wrong)) {<rc-alert>{{ 'staff.plan.amount' | t }}</rc-alert>}
          <rc-field [label]="'staff.plan.noteForPatient' | t" [error]="state.error('note')"><textarea rcInput rows="2" formControlName="note" maxlength="1000"></textarea></rc-field>
          <div class="rc-row end"><p aria-live="polite">{{ 'staff.plan.sum' | t }}: <strong>{{ sum() | money }}</strong></p>
            <a class="rc-btn" [routerLink]="back()">{{ 'staff.cancel' | t }}</a><button class="rc-btn rc-btn-primary" [disabled]="state.busy()" [attr.aria-busy]="state.busy()">{{ 'staff.plan.save' | t }}</button></div>
        </form>
      }
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--rc-space-4); } h2 { font-size: var(--rc-text-lg); } h3 { font-size: var(--rc-text-md); }
    .line { display: flex; flex-wrap: wrap; align-items: end; gap: var(--rc-space-2) var(--rc-space-3); padding: var(--rc-space-3); border: 1px solid var(--rc-border); border-radius: var(--rc-radius); background: var(--rc-surface-raised); }
    .line > strong { flex: 1 1 12rem; align-self: center; overflow-wrap: anywhere; } .line label { display: grid; gap: var(--rc-space-1); font-size: var(--rc-text-sm); } .wide { flex: 1 1 12rem; } .short { inline-size: 5rem; } .price { inline-size: 7.5rem; text-align: end; }
    .end { justify-content: flex-end; } .end p { margin-inline-end: auto; }
  `,
})
export default class PlanEditorPage {
  /** An id, or "new". */
  readonly plan = input.required<string>();
  protected readonly store = inject(PatientStore);
  private readonly api = inject(DentalApi);
  private readonly branch = inject(BranchStore);
  private readonly router = inject(Router);
  private readonly notices = injectSaved();
  private readonly clinic = inject(ClinicApi);
  private readonly key = crypto.randomUUID();
  private seq = 0;
  protected readonly phases = PHASES;
  protected readonly data = resource({ params: () => this.store.id() || undefined, loader: ({ params }) => this.api.chart(params) });
  private readonly services = resource({ loader: () => this.clinic.services() });
  private readonly found = computed(() => (this.data.hasValue() ? this.data.value().plans.find((p) => p.id === this.plan()) : undefined));
  protected readonly locked = computed(() => !this.store.charts() || (this.plan() !== 'new' && this.found()?.status !== 'draft'));
  protected readonly back = computed(() => ['/patients', this.store.id(), 'dental']);

  protected readonly form = inject(NonNullableFormBuilder).group({ name: ['', Validators.required], note: [''] });
  protected readonly state = new FormState(this.form);
  protected readonly lines = signal<readonly Line[]>([]);
  protected readonly phase = signal(1);
  protected readonly choice = new ToothChoice();
  protected readonly tried = signal(false);
  private readonly touched = signal(false);
  private version = 0;
  private loaded = '';

  protected readonly groups = computed(() => PHASES.map((phase) => ({ phase, lines: this.lines().filter((l) => l.phase === phase) })).filter((g) => g.lines.length));
  /** Other plans as they are, this one as it is being written. */
  protected readonly planned = computed(() => {
    const taken = new Set(this.lines().map((l) => l.fromItemId));
    return [...(this.data.hasValue() ? plannedOn(this.data.value().plans.filter((p) => p.id !== this.plan()), null).filter((i) => !taken.has(i.id)) : []), ...this.lines()];
  });
  protected readonly sum = computed(() => fromMinor(this.lines().reduce((n, l) => n + (AMOUNT.test(l.price) ? toMinor(l.price) * l.quantity : 0), 0)));

  constructor() {
    protectUnsaved(() => this.form.dirty || this.touched());
    effect(() => {
      const p = this.found();
      if (!p || this.loaded === p.id) return; // never over what is being written
      this.loaded = p.id;
      this.version = p.version;
      this.form.reset({ name: p.name, note: p.note ?? '' });
      this.lines.set(p.items.map((i) => ({ ...i, key: ++this.seq, price: i.price ?? '', note: i.note ?? '' })));
    });
  }
  protected words = (l: Line) => [l.name, l.tooth === null ? '' : toothText(l.tooth, l.surfaces, this.data.value()?.numbering ?? 'fdi')].filter(Boolean).join(', ');
  protected wrong = (l: Line) => !!l.price && !AMOUNT.test(l.price);
  protected count = (text: string) => Math.min(99, Math.max(1, Math.round(Number(text) || 1)));
  protected readonly find = async (text: string): Promise<ComboOption<Service>[]> => {
    const words = text.toLowerCase();
    return (this.services.hasValue() ? this.services.value() : []).filter((s) => `${s.name} ${s.category}`.toLowerCase().includes(words)).slice(0, 20).map((value) => ({ label: value.name, detail: value.category, value }));
  };
  protected add(s: Service): void {
    const teeth: readonly (number | null)[] = this.choice.teeth().length ? this.choice.teeth() : [null];
    this.change([...this.lines(), ...teeth.map((tooth) => ({ key: ++this.seq, phase: this.phase(), serviceId: s.id, name: s.name, chartCode: s.chartCode, tooth, surfaces: tooth === null ? [] : this.choice.surfaces(), quantity: 1, price: s.price ?? '', note: '', fromItemId: null }))]);
    this.choice.clear();
  }
  protected edit = (l: Line, part: Partial<Line>) => this.change(this.lines().map((x) => (x.key === l.key ? { ...x, ...part } : x)));
  protected remove = (l: Line) => this.change(this.lines().filter((x) => x.key !== l.key));
  private change(lines: readonly Line[]): void {
    this.lines.set(lines);
    this.touched.set(true);
  }
  protected async save(): Promise<void> {
    this.tried.set(true);
    const branchId = this.branch.id(), patientId = this.store.id(), { name, note } = this.form.getRawValue();
    if (!branchId || this.lines().some(this.wrong)) return;
    const data = {
      name, note: orNull(note),
      items: this.groups().flatMap((g) => g.lines).map((l) => ({ phase: l.phase, serviceId: l.serviceId, tooth: l.tooth, surfaces: [...l.surfaces], quantity: l.quantity, price: orNull(l.price), note: orNull(l.note), fromItemId: l.fromItemId })),
    };
    if (!(await this.state.submit(() => (this.plan() === 'new' ? this.api.addPlan(this.key, { ...data, patientId, branchId }) : this.api.savePlan(this.plan(), this.version, data))))) return;
    this.touched.set(false);
    this.notices.saved();
    void this.router.navigate(this.back());
  }
}
