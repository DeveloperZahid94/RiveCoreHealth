import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, resource, signal, untracked, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { Answer, Encounter, Icd10, Prescription, Service, TemplateField, Vitals } from '@rivecore/contracts';
import { Alert, Combobox, type ComboOption, Dialog, Field, Icon, InputDirective, LoadState, TableCards } from '@rivecore/ui';
import { Draft, FormState, I18n, protectUnsaved, ToastService, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchStore } from '../branch.store';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { ClinicalApi } from '../clinical-api';
import { copyLine, DirectionsPipe, isEmpty, LETTER_LABEL, vitalsRead } from '../clinical/clinical-text';
import { VisitView } from '../clinical/visit-view';
import { VitalsDialog } from '../clinical/vitals-dialog';
import { VisitTeeth } from '../dental/visit-teeth';
import { injectSaved } from '../forms';
import { onLiveChange } from '../live';
import { PatientBanner } from '../patients/patient-banner';
import { PatientStore } from '../patients/patient.store';
import { RxEditor } from './rx-editor';
import { SideDialogs } from './side-dialogs';

type Diagnosis = Encounter['diagnoses'][number];
type Procedure = Encounter['procedures'][number];
interface Note { templateId: string | null; answers: Record<string, Answer>; diagnoses: Diagnosis[]; procedures: Procedure[] }

/** One visit: the past on the left, today in the middle, what follows from it on the right (docs 7.5). */
@Component({
  selector: 'rc-visit-workspace',
  imports: [Alert, Combobox, DatePipe, DayPipe, Dialog, DirectionsPipe, Field, Icon, InputDirective, LoadState, PatientBanner, RouterLink, RxEditor, SideDialogs, TableCards, TranslatePipe, VisitTeeth, VisitView, VitalsDialog],
  providers: [PatientStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'key($event)', '(document:visibilitychange)': 'saveSoon()' },
  templateUrl: './workspace.page.html',
  styleUrl: './workspace.page.scss',
})
export default class WorkspacePage {
  readonly id = input.required<string>();
  private readonly api = inject(ClinicalApi);
  private readonly clinic = inject(ClinicApi);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);
  private readonly toasts = inject(ToastService);
  private readonly branches = inject(BranchStore);
  private readonly notices = injectSaved();
  protected readonly store = inject(ClinicStore);
  protected readonly patients = inject(PatientStore);
  protected readonly read = vitalsRead;
  protected readonly letter = LETTER_LABEL;

  protected readonly data = resource({ params: () => this.id(), loader: ({ params }) => this.api.visit(params) });
  protected readonly visit = computed(() => (this.data.hasValue() ? this.data.value() : null));
  protected readonly templates = resource({ params: () => this.visit()?.writing || undefined, loader: () => this.api.templates() });
  private readonly services = resource({ params: () => this.visit()?.writing || undefined, loader: () => this.clinic.services() });
  protected readonly history = resource({ params: () => this.visit()?.patientId, loader: ({ params }) => this.api.ofPatient(params) });
  protected readonly earlier = computed(() => (this.history.hasValue() ? this.history.value().visits.filter((v) => v.id !== this.id()) : []));
  /** Not those of this visit, which are on the right. */
  protected readonly earlierRx = computed(() => (this.history.hasValue() ? this.history.value().prescriptions.filter((r) => r.encounterId !== this.id()).slice(0, 5) : []));
  protected readonly besideId = signal<string | undefined>(undefined);
  protected readonly beside = resource({ params: () => this.besideId(), loader: ({ params }) => this.api.visit(params) });

  // ---- The note. Lives in memory and on the server, never in the browser's storage (P-10).
  protected readonly note = signal<Note>({ templateId: null, answers: {}, diagnoses: [], procedures: [] });
  private version = 0;
  private loaded = '';
  protected readonly draft = new Draft(async () => {
    const { templateId, answers, diagnoses, procedures } = this.note();
    this.version = (await this.api.save(this.id(), {
      version: this.version, templateId, answers: Object.fromEntries(Object.entries(answers).filter(([, a]) => !isEmpty(a))), diagnoses, procedures: procedures.map(({ serviceId, quantity, note, tooth, surfaces, planItemId }) => ({ serviceId, quantity, note, tooth, surfaces, planItemId })),
    })).version;
  });
  protected readonly definition = computed(() => {
    const t = this.visit()?.template, id = this.note().templateId;
    // The form this visit was started with, even when the clinic has changed it since.
    return id === t?.id ? t?.definition : this.templates.hasValue() ? this.templates.value().find((x) => x.id === id)?.definition : undefined;
  });
  protected readonly blank = computed(() => {
    const n = this.note(), v = this.visit();
    return !!v && Object.values(n.answers).every(isEmpty) && !n.diagnoses.length && !n.procedures.length && !v.letters.length && v.prescriptions.every((r) => r.status === 'draft' && !r.items.length);
  });
  protected readonly prescribes = computed(() => { const v = this.visit(); return !!v && this.store.can('rx.write') && this.active() && (v.writing || (v.mine && v.status === 'signed')); });
  /** The clinic may write at all. */
  protected readonly active = computed(() => this.store.clinic()?.status !== 'read_only');
  protected readonly action = new FormState(inject(FormBuilder).group({}));

  constructor() {
    protectUnsaved(this.draft.unsaved);
    inject(DestroyRef).onDestroy(() => this.draft.stop());
    effect(() => {
      const v = this.visit();
      if (v) untracked(() => this.adopt(v));
    });
    effect(() => {
      if (this.draft.state() === 'blocked') untracked(() => void this.compare());
    });
    onLiveChange(computed(() => { const b = this.visit()?.branchId; return this.branches.all().some((x) => x.id === b) ? b : undefined; }), ['visit.changed'], () => this.data.reload());
  }
  /** Shows what the server has, but never over something that is not saved yet, or newer. */
  private adopt(v: Encounter, always = false): void {
    if (!always && this.loaded === v.id && (this.draft.unsaved() || v.version < this.version)) return;
    if (this.loaded !== v.id) {
      this.draft.reset();
      this.besideId.set(undefined);
    }
    this.loaded = v.id;
    this.version = v.version;
    this.patients.id.set(v.patientId);
    this.note.set({ templateId: v.template?.id ?? null, answers: { ...v.answers }, diagnoses: v.diagnoses, procedures: v.procedures });
  }
  private change(part: Partial<Note>): void {
    this.note.update((n) => ({ ...n, ...part }));
    this.draft.change();
  }
  protected answer(f: TemplateField, value: Answer): void {
    this.change({ answers: { ...this.note().answers, [f.key]: value } });
  }
  protected number = (text: string) => (text === '' || Number.isNaN(Number(text)) ? null : Number(text));
  /** Leaving a field, or the window. */
  protected saveSoon(): void {
    if (this.draft.state() === 'waiting') void this.draft.flush();
  }
  protected async save(): Promise<void> {
    if (await this.draft.flush()) this.draft.savedAt.update((at) => at ?? new Date());
  }
  /** For the route: saves first. False when something could not be saved. */
  leave = () => this.draft.flush();

  protected key(e: KeyboardEvent): void {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !this.visit()?.writing) return;
    if (e.key.toLowerCase() === 's') {
      e.preventDefault();
      void this.save();
    } else if (e.key === 'Enter' && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      void this.askSign();
    }
  }

  // ---- Diagnoses and procedures
  protected readonly findDiagnosis = async (text: string): Promise<ComboOption<Icd10>[]> => (await this.api.findDiagnoses(text)).map((value) => ({ label: value.name, detail: value.code, value }));
  protected readonly asTyped = (text: string) => this.i18n.t('staff.consult.asTyped', { text });
  protected addDiagnosis(name: string, icd10: string | null): void {
    if (!this.note().diagnoses.some((d) => d.name === name)) this.change({ diagnoses: [...this.note().diagnoses, { name, icd10 }] });
  }
  protected removeDiagnosis = (d: Diagnosis) => this.change({ diagnoses: this.note().diagnoses.filter((x) => x !== d) });
  protected readonly offered = computed(() => (this.services.hasValue() ? this.services.value() : []));
  protected readonly findService = async (text: string): Promise<ComboOption<Service>[]> => {
    const words = text.toLowerCase();
    return this.offered().filter((s) => `${s.name} ${s.category}`.toLowerCase().includes(words)).slice(0, 20).map((value) => ({ label: value.name, detail: value.category, value }));
  };
  protected addTreatments = (more: Procedure[]) => this.change({ procedures: [...this.note().procedures, ...more] });
  protected addProcedure = (s: Service) => this.addTreatments([{ serviceId: s.id, service: s.name, quantity: 1, note: null, tooth: null, surfaces: [], planItemId: null, toothText: null }]);
  protected editProcedure = (p: Procedure, part: Partial<Procedure>) => this.change({ procedures: this.note().procedures.map((x) => (x === p ? { ...x, ...part } : x)) });
  protected removeProcedure = (p: Procedure) => this.change({ procedures: this.note().procedures.filter((x) => x !== p) });
  protected quantity = (text: string) => Math.min(99, Math.max(1, Math.round(Number(text) || 1)));

  // ---- Another form
  private readonly templateDialog = viewChild<Dialog>('templateDialog');
  private readonly signDialog = viewChild<Dialog>('signDialog');
  protected readonly nextTemplate = signal<{ id: string; lost: string[] } | null>(null);
  protected chooseTemplate(select: HTMLSelectElement): void {
    const next = (this.templates.value() ?? []).find((t) => t.id === select.value), n = this.note();
    if (!next) return;
    const keep = new Set(next.definition.sections.flatMap((s) => s.fields.map((f) => f.key)));
    const lost = (this.definition()?.sections ?? []).flatMap((s) => s.fields).filter((f) => !keep.has(f.key) && !isEmpty(n.answers[f.key])).map((f) => f.label);
    this.nextTemplate.set({ id: next.id, lost });
    if (!lost.length) return this.useTemplate();
    select.value = n.templateId ?? '';
    this.templateDialog()?.open();
  }
  protected useTemplate(): void {
    const next = this.nextTemplate(), t = (this.templates.value() ?? []).find((x) => x.id === next?.id);
    if (!t) return;
    const keep = new Set(t.definition.sections.flatMap((s) => s.fields.map((f) => f.key)));
    this.change({ templateId: t.id, answers: Object.fromEntries(Object.entries(this.note().answers).filter(([k]) => keep.has(k))) });
    this.templateDialog()?.close();
    // The page shows the new form only once the visit has it, with the number it was saved under.
    void this.draft.flush().then((ok) => ok && this.data.reload());
  }

  // ---- Somebody else, or another window, changed it
  protected readonly other = signal<Encounter | null>(null);
  private async compare(): Promise<void> {
    this.other.set(await this.api.visit(this.id()).catch(() => null));
  }
  protected readonly differences = computed(() => {
    const o = this.other(), n = this.note();
    if (!o) return [];
    const labels = new Map([...(o.template?.definition.sections ?? []), ...(this.definition()?.sections ?? [])].flatMap((s) => s.fields).map((f) => [f.key, f.label]));
    const show = (a: Answer | undefined) => (isEmpty(a) ? '–' : a === true ? this.i18n.t('staff.yes') : String(a));
    const rows = [...labels].map(([key, label]) => ({ label, mine: show(n.answers[key]), theirs: show(o.answers[key]) }));
    const names = (list: { name?: string; service?: string; toothText?: string | null }[]) => list.map((x) => [x.name ?? x.service, x.toothText].filter(Boolean).join(' ')).join(', ') || '–';
    rows.push({ label: this.i18n.t('staff.consult.diagnoses'), mine: names(n.diagnoses), theirs: names(o.diagnoses) }, { label: this.i18n.t('staff.consult.procedures'), mine: names(n.procedures), theirs: names(o.procedures) });
    return rows.filter((r) => r.mine !== r.theirs);
  });
  protected keepMine(): void {
    const o = this.other();
    if (!o) return;
    this.version = o.version;
    this.other.set(null);
    this.draft.resume();
  }
  protected keepTheirs(): void {
    const o = this.other();
    if (!o) return;
    this.draft.reset();
    this.adopt(o, true);
    this.other.set(null);
    this.data.reload();
  }
  protected async takeOver(): Promise<void> {
    if (!(await this.action.submit(() => this.api.takeOver(this.id()).then(() => true)))) return;
    if (this.draft.unsaved()) await this.compare(); // then the person decides whose text stays
    this.data.reload();
  }

  // ---- Vitals, prescription, letters
  private readonly vitals = viewChild(VitalsDialog);
  private readonly rx = viewChild(RxEditor);
  protected readonly side = viewChild(SideDialogs);
  protected measure(): void {
    const p = this.patients.patient();
    if (p) this.vitals()?.open(p);
  }
  protected async removeVitals(v: Vitals): Promise<void> {
    await this.api.voidVitals(v.id).then(this.notices.saved, this.notices.failed);
    this.data.reload();
  }
  protected repeat = (r: Prescription) => this.rx()?.add(r.items.map(copyLine));
  protected readonly handOver = computed(() => { const p = this.patients.patient(); return p ? { patient: { id: p.id, mrn: p.mrn, fullName: p.fullName } } : {}; });

  // ---- The end of it
  protected readonly signing = new FormState(inject(FormBuilder).group({}));
  protected async askSign(): Promise<void> {
    if (!(await this.draft.flush())) return;
    this.signing.reset();
    this.data.reload();
    this.signDialog()?.open();
  }
  protected async sign(): Promise<void> {
    if (!(await this.signing.submit(() => this.api.sign(this.id(), this.version).then(() => true)))) return;
    this.signDialog()?.close();
    this.toasts.success(this.i18n.t('staff.consult.nowSigned'));
    this.data.reload();
    this.history.reload();
  }
  protected async discard(patientId: string): Promise<void> {
    if (!(await this.draft.flush()) || !(await this.action.submit(() => this.api.discard(this.id()).then(() => true)))) return;
    void this.router.navigate(['/patients', patientId, 'visits']);
  }
}
