import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, resource, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { type AllergyCheck, type Encounter, FREQUENCIES, type Frequency, type Medicine, type Prescription, type Route, ROUTES, type RxLine, type RxLineInput } from '@rivecore/contracts';
import { rxQuantity } from '@rivecore/domain';
import { Alert, Combobox, type ComboOption, Dialog, Field, Icon, InputDirective } from '@rivecore/ui';
import { FormState, I18n, TranslatePipe } from '@rivecore/web-core';
import { ClinicalApi } from '../clinical-api';
import { copyLine, DirectionsPipe, FREQUENCY_LABEL, lineInput, ROUTE_LABEL, RX_STATUS } from '../clinical/clinical-text';
import { injectSaved, orNull } from '../forms';

type Chosen = Pick<RxLineInput, 'itemId' | 'medicineCode' | 'name'>;
/** Where a medicine usually goes, from the words of its form. The prescriber sees and can change it. */
const BY_FORM: [RegExp, Route][] = [
  [/sublingual/i, 'sublingual'], [/vaginal|pessar/i, 'vaginal'], [/supposit|rectal/i, 'rectal'], [/mouthwash/i, 'mouthwash'], [/inhal|nebuli/i, 'inhaled'], [/nasal/i, 'nasal'], [/\beye\b/i, 'eye'], [/\bear\b/i, 'ear'],
  [/inject|cartridge|infusion/i, 'injection'], [/cream|ointment|gel\b|lotion|shampoo/i, 'topical'], [/tablet|capsule|syrup|oral|sachet/i, 'oral'],
];

/** The prescription of a visit: one line per medicine, each one saved as it is added (C-2). */
@Component({
  selector: 'rc-rx-editor',
  imports: [Alert, Combobox, Dialog, DirectionsPipe, Field, Icon, InputDirective, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  templateUrl: './rx-editor.html',
  styles: `
    ul { display: grid; gap: var(--rc-space-2); margin: 0; padding: 0; list-style: none; }
    li { display: grid; gap: var(--rc-space-1); padding: var(--rc-space-2) var(--rc-space-3); border: 1px solid var(--rc-border); border-radius: var(--rc-radius); overflow-wrap: anywhere; }
    li .rc-row { gap: var(--rc-space-1); } li .rc-btn { padding-inline: var(--rc-space-2); }
    .allergy { display: flex; gap: var(--rc-space-2); color: var(--rc-alert-clinical); font-weight: 600; }
    summary { min-block-size: var(--rc-target); align-content: center; font-weight: 600; cursor: pointer; }
    .favourite { display: flex; align-items: center; justify-content: space-between; }
    .favourite .use { flex: 1; display: block; padding-block: var(--rc-space-2); text-align: start; }
  `,
})
export class RxEditor {
  readonly visit = input.required<Encounter>();
  readonly changed = output();
  private readonly api = inject(ClinicalApi);
  private readonly i18n = inject(I18n);
  private readonly notices = injectSaved();
  protected readonly status = RX_STATUS;
  protected readonly routes = ROUTES;
  protected readonly routeLabel = ROUTE_LABEL;
  protected readonly frequencies = FREQUENCIES;
  protected readonly frequencyLabel = FREQUENCY_LABEL;
  protected readonly favourites = resource({ loader: () => this.api.favourites() });
  protected readonly issued = computed(() => this.visit().prescriptions.filter((r) => r.status !== 'draft'));
  /** What the server has. An answer that was on its way while a line was saved does not undo it. */
  protected readonly draft = linkedSignal<Prescription | null, Prescription | null>({
    source: () => this.visit().prescriptions.find((r) => r.status === 'draft') ?? null,
    computation: (now, before) => (now && before?.value?.id === now.id && before.value.version > now.version ? before.value : now),
  });
  protected readonly action = new FormState(inject(FormBuilder).group({}));

  protected readonly find = async (text: string): Promise<ComboOption<Medicine>[]> =>
    (await this.api.findMedicines(text)).map((value) => ({ label: value.name, detail: value.own ? this.i18n.t('staff.rx.own') : undefined, value }));
  protected readonly asTyped = (text: string) => this.i18n.t('staff.consult.asTyped', { text });
  protected readonly unclear = (l: RxLine) => l.allergies.length > 0 && !l.overrideReason;

  private store(items: RxLineInput[], note = this.draft()?.note ?? null): Promise<true | undefined> {
    return this.action.submit(async () => {
      this.draft.set(await this.api.saveRx(this.visit().id, { version: this.draft()?.version ?? null, note, items }));
      return true as const;
    }).then((ok) => { this.changed.emit(); return ok; });
  }
  /** From a favourite or an earlier prescription: checked like any other, and never twice. */
  async add(lines: RxLineInput[]): Promise<void> {
    const have = (this.draft()?.items ?? []).map(lineInput), fresh = lines.filter((l) => !have.some((h) => h.name === l.name));
    if (fresh.length && (await this.store([...have, ...fresh]))) this.notices.saved();
  }
  protected remove = (line: RxLine) => this.store((this.draft()?.items ?? []).filter((l) => l.id !== line.id).map(lineInput));
  protected saveNote = (text: string) => this.store((this.draft()?.items ?? []).map(lineInput), orNull(text));
  protected async issue(r: Prescription): Promise<void> {
    if (await this.action.submit(() => this.api.issueRx(r.id, r.version))) this.notices.saved();
    this.changed.emit();
  }
  protected async forget(id: string): Promise<void> {
    await this.api.removeFavourite(id).catch(this.notices.failed);
    this.favourites.reload();
  }

  // ---- One line
  private readonly lineDialog = viewChild.required<Dialog>('lineDialog');
  private readonly cancelDialog = viewChild.required<Dialog>('cancelDialog');
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly chosen = signal<Chosen>({ itemId: null, medicineCode: null, name: '' });
  protected readonly editing = signal<RxLine | null>(null);
  protected readonly check = signal<AllergyCheck | 'waiting' | 'failed'>('waiting');
  protected readonly matches = computed(() => { const c = this.check(); return typeof c === 'object' ? c.allergies : []; });
  protected readonly unknown = computed(() => { const c = this.check(); return typeof c === 'object' && !c.checked; });
  protected readonly form = this.fb.group({
    dose: ['', Validators.required], route: ['' as Route | '', Validators.required], frequency: ['' as Frequency | '', Validators.required], durationDays: [null as number | null, [Validators.min(1), Validators.max(365)]],
    quantity: ['', [Validators.required, Validators.pattern(/^(?!0+(\.0+)?$)\d{1,5}(\.\d{1,2})?$/)]], instructions: [''], overrideReason: [''], favourite: [false],
  });
  protected readonly state = new FormState(this.form);
  /** The last quantity worked out here. One typed by hand is never replaced. */
  private calculated = '';

  constructor() {
    const { dose, frequency, durationDays, quantity } = this.form.controls;
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      if (quantity.value !== this.calculated) return;
      const n = rxQuantity(dose.value, frequency.value, durationDays.value);
      this.calculated = n === null ? '' : String(n);
      if (quantity.value !== this.calculated) quantity.setValue(this.calculated);
    });
  }
  protected pick = (m: Chosen) => this.edit({ itemId: m.itemId, medicineCode: m.medicineCode, name: m.name }, null);
  protected typed = (name: string) => this.pick({ itemId: null, medicineCode: null, name });
  protected edit(medicine: Chosen, line: RxLine | null): void {
    this.chosen.set(medicine);
    this.editing.set(line);
    this.calculated = line ? String(rxQuantity(line.dose, line.frequency, line.durationDays) ?? '') : '';
    this.form.reset(line ? { dose: line.dose, route: line.route, frequency: line.frequency, durationDays: line.durationDays, quantity: line.quantity, instructions: line.instructions ?? '', overrideReason: line.overrideReason ?? '' }
      : { route: BY_FORM.find(([words]) => words.test(medicine.name))?.[1] ?? '' });
    this.state.reset();
    this.check.set('waiting');
    void this.compare(medicine);
    this.lineDialog().open();
  }
  private async compare(m: Chosen): Promise<void> {
    const result = await this.api.allergies(this.visit().patientId, m.medicineCode ?? null, m.name).catch(() => 'failed' as const);
    if (this.chosen() !== m) return;
    this.check.set(result);
    const reason = this.form.controls.overrideReason;
    reason.setValidators(this.matches().length ? Validators.required : null);
    reason.updateValueAndValidity();
  }
  protected async saveLine(): Promise<void> {
    const { favourite, instructions, overrideReason, ...v } = this.form.getRawValue(), old = this.editing();
    const line = { ...this.chosen(), ...v, instructions: orNull(instructions), overrideReason: orNull(overrideReason) } as RxLineInput;
    const all = this.draft()?.items ?? [];
    const done = await this.state.submit(async () => {
      this.draft.set(await this.api.saveRx(this.visit().id, { version: this.draft()?.version ?? null, note: this.draft()?.note ?? null, items: old ? all.map((l) => (l.id === old.id ? line : lineInput(l))) : [...all.map(lineInput), line] }));
      return true;
    });
    this.changed.emit();
    if (!done) return;
    this.lineDialog().close();
    this.action.reset();
    if (favourite) await this.api.addFavourite({ ...line, overrideReason: null }).then(() => this.favourites.reload(), this.notices.failed);
  }
  protected again = (r: Prescription) => this.add(r.items.map(copyLine));

  // ---- Cancelling an issued one
  protected readonly cancelling = signal<Prescription | null>(null);
  protected readonly cancelForm = this.fb.group({ reason: ['', Validators.required] });
  protected readonly cancelState = new FormState(this.cancelForm);
  protected askCancel(r: Prescription): void {
    this.cancelling.set(r);
    this.cancelForm.reset();
    this.cancelState.reset();
    this.cancelDialog().open();
  }
  protected async cancel(): Promise<void> {
    const r = this.cancelling();
    if (!r || (await this.cancelState.submit(() => this.api.cancelRx(r.id, this.cancelForm.getRawValue().reason).then(() => true))) !== true) return;
    this.cancelDialog().close();
    this.notices.saved();
    this.changed.emit();
  }
}
