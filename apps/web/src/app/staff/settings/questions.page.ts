import { ChangeDetectionStrategy, Component, computed, effect, inject, resource, signal } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { type BookingQuestion, type BookingQuestions, type BookingStep, type BookingWord, MAX_OPTIONS, MAX_QUESTION_STEPS, MAX_QUESTIONS, QUESTION_KINDS, type QuestionKind, wordLimit } from '@rivecore/contracts';
import { Alert, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { FormState, I18n, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { BOOKING_DEFAULT } from './booking-words';
import { injectNotices } from './shared';

const KIND: Record<QuestionKind, string> = { text: 'staff.questions.text', long: 'staff.questions.long', yes_no: 'staff.questions.yesNo', choice: 'staff.questions.choice' };
const moved = <T>(all: readonly T[], i: number, by: number): T[] => { const next = [...all]; [next[i], next[i + by]] = [next[i + by], next[i]]; return next; };

type Flag = 'practitioner' | 'sex' | 'note';
/** A question that is there from the start: `word` can be written anew, `flag` can be taken out. */
interface Ask { text: string; kind: string; word?: BookingWord; flag?: Flag }
interface Fixed { key: 'service' | 'time' | 'patient' | 'confirm'; title: BookingWord; asks: Ask[]; /** Why the rest has to stay. */ why: string }
const FIXED: Fixed[] = [
  { key: 'service', title: 'serviceTitle', why: 'staff.questions.whyService', asks: [{ text: 'staff.questions.askBranch', kind: 'staff.questions.askBranchText' }, { text: 'staff.questions.askService', kind: 'staff.questions.askServiceText' }] },
  { key: 'time', title: 'timeTitle', why: 'staff.questions.whyTime', asks: [{ text: 'staff.questions.askWith', kind: 'staff.questions.askWithText', word: 'with', flag: 'practitioner' }, { text: 'staff.questions.askTime', kind: 'staff.questions.askTimeText' }] },
  { key: 'patient', title: 'patientTitle', why: 'staff.questions.whyPatient', asks: [
    { text: 'staff.questions.askEmail', kind: 'staff.questions.askEmailText' }, { text: 'staff.questions.askRelation', kind: 'staff.questions.choice', word: 'relation' }, { text: 'staff.questions.askName', kind: 'staff.questions.text', word: 'fullName' },
    { text: 'staff.questions.askBirth', kind: 'staff.questions.date', word: 'birth' }, { text: 'staff.questions.askSex', kind: 'staff.questions.choice', word: 'sex', flag: 'sex' }, { text: 'staff.questions.askPhone', kind: 'staff.questions.text', word: 'phone' }] },
  { key: 'confirm', title: 'confirmTitle', why: 'staff.questions.whyConfirm', asks: [{ text: 'staff.questions.askCheck', kind: 'staff.questions.askCheckText' }, { text: 'staff.questions.askNote', kind: 'staff.questions.long', word: 'note', flag: 'note' }] },
];

/** The whole online booking as patients see it (docs 5.3): every step and question can be opened, written anew and, where a booking works without it, removed. */
@Component({
  selector: 'rc-questions-page',
  imports: [Alert, Field, Icon, InputDirective, LoadState, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './questions.page.html',
  styleUrl: './questions.page.scss',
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
  protected readonly limit = wordLimit;
  protected readonly moved = moved;
  protected readonly settings = resource({ loader: () => this.api.settings() });
  private readonly services = resource({ loader: () => this.api.services() });
  protected readonly bookable = computed(() => (this.services.hasValue() ? this.services.value() : []).filter((s) => s.portalBookable && s.practitioners));
  /** As on the screen; `service` is '' while the step is removed and no service is chosen yet. */
  protected readonly now = signal<BookingQuestions | null>(null);
  protected readonly dirty = signal(false);
  protected readonly tried = signal(false);
  protected readonly state = new FormState(inject(FormBuilder).group({}));

  /** The open step: one of the four, or `q0`…, the clinic's own. */
  protected readonly open = signal<string>('service');
  protected readonly flow = computed(() => {
    const q = this.now(), fixed = (f: Fixed) => ({ key: f.key as string, name: this.word(f.key), out: f.key === 'service' && !!q && q.service !== null });
    return [...FIXED.slice(0, 3).map(fixed), ...(q?.steps ?? []).map((s, i) => ({ key: `q${i}`, name: s.title.trim() || this.i18n.t('staff.questions.untitled'), out: false })), fixed(FIXED[3])];
  });
  protected readonly current = computed(() => this.flow().find((s) => s.key === this.open()) ?? this.flow()[0]);
  protected readonly at = computed(() => this.current().key);
  protected readonly fixed = computed(() => FIXED.find((f) => f.key === this.at()));
  protected readonly index = computed(() => Number(this.at().slice(1)));
  protected readonly own = computed(() => (this.fixed() ? undefined : this.now()?.steps[this.index()]));
  protected readonly gone = computed(() => this.fixed()?.asks.filter((x) => x.flag && !this.now()?.[x.flag]) ?? []);
  /** Something is not as the software brings it. */
  protected readonly changed = computed(() => { const q = this.now(); return !!q && (!!q.steps.length || !q.practitioner || !q.note || !q.sex || q.service !== null || !!Object.keys(this.words(q)).length); });

  constructor() {
    protectUnsaved(() => this.dirty());
    effect(() => {
      if (this.settings.hasValue() && !this.dirty()) this.now.set(this.settings.value().questions);
    });
  }
  private standard = (w: BookingWord) => this.i18n.t(BOOKING_DEFAULT[w]);
  protected word = (w: BookingWord) => this.now()?.words[w] ?? this.standard(w);
  /** Empty is fine: then the standard text is back. */
  protected short = (w: BookingWord) => (this.tried() && this.now()?.words[w]?.trim().length === 1 ? this.i18n.t('staff.questions.twoLetters') : '');
  /** Only what differs is kept, so that a better standard text reaches everybody else. */
  private words = (q: BookingQuestions): BookingQuestions['words'] => Object.fromEntries((Object.keys(q.words) as BookingWord[]).map((w) => [w, q.words[w]?.trim() ?? '']).filter(([w, text]) => text && text !== this.standard(w as BookingWord)));

  /** Never changes afterwards, so an answer finds its question. */
  protected empty = (): BookingQuestion => ({ id: `q${crypto.randomUUID().replaceAll('-', '').slice(0, 10)}`, label: '', kind: 'text', options: [], required: false });
  protected without = <T>(all: readonly T[], i: number): T[] => all.filter((_, x) => x !== i);
  protected options = (q: BookingQuestion) => [...new Set(q.options.map((o) => o.trim()).filter(Boolean))].slice(0, MAX_OPTIONS);
  protected change(part: Partial<BookingQuestions>): void {
    this.now.update((q) => q && { ...q, ...part });
    this.dirty.set(true);
  }
  protected say = (w: BookingWord, text: string) => this.change({ words: { ...this.now()?.words, [w]: text } });
  protected keep = (flag: Flag, on: boolean) => this.change({ [flag]: on });
  protected addStep(): void {
    const steps = this.now()?.steps ?? [];
    this.change({ steps: [...steps, { title: '', questions: [this.empty()] }] });
    this.open.set(`q${steps.length}`);
  }
  protected move(i: number, by: number): void {
    this.change({ steps: moved(this.now()?.steps ?? [], i, by) });
    this.open.set(`q${i + by}`);
  }
  protected drop(i: number): void {
    this.change({ steps: this.without(this.now()?.steps ?? [], i) });
    this.open.set(i ? `q${i - 1}` : 'patient');
  }
  protected reset(): void {
    this.change({ steps: [], practitioner: true, note: true, sex: true, service: null, words: {} });
    this.open.set('service');
  }
  protected step(i: number, part: Partial<BookingStep>): void {
    this.change({ steps: (this.now()?.steps ?? []).map((s, x) => (x === i ? { ...s, ...part } : s)) });
  }
  protected question(i: number, j: number, part: Partial<BookingQuestion>): void {
    this.step(i, { questions: (this.now()?.steps[i].questions ?? []).map((q, x) => (x === j ? { ...q, ...part } : q)) });
  }
  /** The first step with something missing in it. */
  private wrong(q: BookingQuestions): string | undefined {
    const bad = (w: BookingWord) => q.words[w]?.length === 1;
    return FIXED.find((f) => (f.key === 'service' && q.service === '') || [f.key, f.title, ...f.asks.map((x) => x.word)].some((w) => w && bad(w)))?.key
      ?? q.steps.flatMap((s, i) => (s.title.trim().length < 2 || s.questions.some((x) => x.label.trim().length < 2 || (x.kind === 'choice' && x.options.length < 2)) ? [`q${i}`] : []))[0];
  }
  protected async save(): Promise<void> {
    const q = this.now(), version = this.settings.value()?.version;
    if (!q || !version) return;
    this.tried.set(true);
    const next = { ...q, words: this.words(q), steps: q.steps.map((s) => ({ ...s, questions: s.questions.map((x) => ({ ...x, options: x.kind === 'choice' ? this.options(x) : [] })) })) };
    const wrong = this.wrong(next);
    if (wrong) {
      this.open.set(wrong);
      return void this.state.summary.set(this.i18n.t('error.fields'));
    }
    if (!(await this.state.submit(() => this.api.saveSettings('questions', version, next)))) return;
    this.dirty.set(false);
    this.tried.set(false);
    this.notices.saved();
    this.settings.reload();
    void this.api.refreshSite(this.store.clinic()?.slug ?? ''); // "see it as patients do" shows it at once
  }
}
