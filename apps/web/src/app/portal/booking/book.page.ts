import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, type ElementRef, inject, input, resource, signal, viewChild } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { BookingWord, Hold, PortalAppointment } from '@rivecore/contracts';
import { Alert, Field, Icon, InputDirective, LoadState } from '@rivecore/ui';
import { ApiError, FormState, I18n, PatientAuth, TranslatePipe } from '@rivecore/web-core';
import { CodeForm } from '../code-form';
import { PersonForm } from '../person-form';
import { PortalApi } from '../portal-api';
import { DayPipe, dayText, MoneyPipe, RELATION } from '../portal-text';
import { PortalStore } from '../portal.store';
import { VisitTools } from '../visit-tools';
import { fewAtOnce, FewArrows } from './few';
import { BookSteps, type StepView } from './steps';
import { type Picked, TimePicker } from './time-picker';

type Fixed = 'what' | 'when' | 'who' | 'confirm';
/** `q0`…: the clinic's own steps, between "who" and "confirm". */
type Step = Fixed | `q${number}`;
/** What each step is called on the line and above its question. The clinic can write its own. */
const LABEL: Record<Fixed, [BookingWord, string]> = { what: ['service', 'portal.step.service'], when: ['time', 'portal.step.time'], who: ['patient', 'portal.step.patient'], confirm: ['confirm', 'portal.step.check'] };
const TITLE: Record<Fixed, [BookingWord, string]> = { what: ['serviceTitle', 'portal.step.what'], when: ['timeTitle', 'portal.step.when'], who: ['patientTitle', 'portal.step.who'], confirm: ['confirmTitle', 'portal.step.confirm'] };

/** Booking in connected steps, four and those of the clinic (docs 5.3): a tap answers a step and opens the next one, and each fits in the window. The step is in the address, so the phone's back button goes one step back; the choices are not. */
@Component({
  selector: 'rc-book-page',
  imports: [Alert, BookSteps, CodeForm, DayPipe, FewArrows, Field, Icon, InputDirective, LoadState, MoneyPipe, PersonForm, ReactiveFormsModule, RouterLink, TimePicker, TranslatePipe, VisitTools],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './book.page.html',
  styleUrl: './book.page.scss',
})
export default class BookPage {
  /** From the address: a step, a service, and a practitioner. */
  readonly step = input<string>();
  readonly service = input<string>();
  readonly with = input<string>();

  protected readonly store = inject(PortalStore);
  protected readonly auth = inject(PatientAuth);
  private readonly api = inject(PortalApi);
  private readonly router = inject(Router);
  private readonly i18n = inject(I18n);
  private readonly asks = computed(() => this.store.clinic()?.questions.steps ?? []);
  protected readonly steps = computed<Step[]>(() => [...(this.always() && this.branches().length === 1 ? [] : ['what' as const]), 'when', 'who', ...this.asks().map((_, i) => `q${i}` as const), 'confirm']);
  protected readonly title = computed(() => {
    const at = this.at() as Fixed;
    return this.question()?.title ?? (at === 'what' && (!this.branchId() || this.always()) ? this.i18n.t('portal.what.where') : this.store.word(...TITLE[at]));
  });
  protected readonly relation = RELATION;

  // ---- What
  private readonly branchChoice = signal('');
  private readonly serviceChoice = signal('');
  /** Empty: whoever is free. */
  protected readonly practitionerId = signal('');
  protected readonly branches = computed(() => this.store.clinic()?.branches.filter((b) => b.bookable) ?? []);
  protected readonly branchId = computed(() => (this.branches().some((b) => b.id === this.branchChoice()) ? this.branchChoice() : this.branches().length === 1 ? this.branches()[0].id : ''));
  private readonly atBranch = computed(() => this.store.clinic()?.practitioners.filter((p) => p.branchIds.includes(this.branchId())) ?? []);
  /** Services somebody at this branch offers; after "book with …", those of that person. */
  protected readonly services = computed(() => {
    const here = new Set(this.atBranch().map((p) => p.id)), one = here.has(this.with() ?? '') ? this.with() : undefined;
    return this.store.clinic()?.services.filter((s) => s.practitionerIds.some((id) => (one ? id === one : here.has(id)))) ?? [];
  });
  /** The clinic took the question out: this service, always. If it cannot be booked here, the question is back. */
  protected readonly always = computed(() => { const id = this.store.clinic()?.questions.service; return id ? this.services().find((s) => s.id === id) : undefined; });
  protected readonly chosenService = computed(() => this.services().find((s) => s.id === this.serviceChoice()) ?? this.always());
  protected readonly serviceId = computed(() => this.chosenService()?.id ?? '');
  protected readonly people = computed(() => this.atBranch().filter((p) => this.chosenService()?.practitionerIds.includes(p.id)));
  /** Somebody who does not offer the chosen service is no choice. */
  protected readonly practitioner = computed(() => this.people().find((p) => p.id === this.practitionerId()));
  protected readonly search = signal('');
  private readonly box = viewChild<ElementRef<HTMLElement>>('box');
  protected readonly few = fewAtOnce({
    all: () => { const words = this.search().trim().toLowerCase(); return this.services().filter((s) => s.name.toLowerCase().includes(words)); },
    box: this.box, row: 84, least: 2, reset: () => `${this.search()} ${this.branchId()}`,
  });
  protected readonly branch = computed(() => this.branches().find((b) => b.id === this.branchId()));

  // ---- When
  protected readonly slot = signal<(Picked & Hold) | null>(null);
  private readonly holdEnds = signal(0);
  private readonly now = signal(Date.now());
  protected readonly left = computed(() => (this.slot() ? Math.max(0, Math.ceil((this.holdEnds() - this.now()) / 1000)) : 0));
  protected readonly clock = computed(() => `${Math.floor(this.left() / 60)}:${String(this.left() % 60).padStart(2, '0')}`);
  protected readonly holding = signal(false);
  protected readonly asked = signal(0);
  protected readonly notice = signal('');

  // ---- Who
  protected readonly me = resource({ params: () => !!this.auth.session() || undefined, loader: () => this.api.me() });
  protected readonly open = computed(() => (this.me.hasValue() ? this.me.value().people.filter((p) => !p.closed) : []));
  private readonly personChoice = signal('');
  /** With one person in the account there is nothing to ask; the last step names them. */
  protected readonly patientId = computed(() => this.personChoice() || (this.open().length === 1 ? this.open()[0].patientId : ''));
  protected readonly patient = computed(() => this.open().find((p) => p.patientId === this.patientId()));
  protected readonly adding = signal(false);

  // ---- The clinic's own questions
  protected readonly answers = signal<Record<string, string>>({});
  /** Somebody tried to go on with a question open. */
  protected readonly missed = signal(false);
  protected readonly question = computed(() => { const at = this.at(); return at.startsWith('q') ? this.asks()[Number(at.slice(1))] : undefined; });
  private readonly firstOpen = computed(() => this.asks().findIndex((s) => s.questions.some((q) => q.required && !this.answers()[q.id]?.trim())));
  protected readonly given = computed(() => this.asks().flatMap((s) => s.questions).flatMap((q) => (this.answers()[q.id]?.trim() ? [{ id: q.id, label: q.label, answer: this.answers()[q.id] }] : [])));

  // ---- Confirm
  protected readonly form = new FormGroup({ note: new FormControl('', { nonNullable: true }) });
  protected readonly state = new FormState(this.form);
  protected readonly noting = signal(false);
  private key = crypto.randomUUID();
  protected readonly done = signal<PortalAppointment | null>(null);

  /** The step of the address, but never one whose questions are still open. */
  protected readonly at = computed<Step>(() => {
    const all = this.steps(), wanted = all.find((s) => s === this.step()) ?? (this.service() ? 'when' : all[0]); // the service was chosen on the website
    if (wanted === 'what' || !this.branchId() || !this.chosenService()) return 'what';
    if (wanted === 'when' || !this.slot()) return 'when';
    if (wanted === 'who' || !this.patient()) return 'who';
    const open = this.firstOpen();
    return open >= 0 && all.indexOf(wanted) > all.indexOf(`q${open}`) ? `q${open}` : wanted;
  });
  protected readonly number = computed(() => this.steps().indexOf(this.at()) + 1);
  protected readonly view = computed((): StepView[] => {
    const slot = this.slot(), service = this.chosenService()?.name;
    const value: Record<Fixed, string | undefined> = { what: this.always() ? this.branch()?.name : service, when: slot ? `${dayText(slot.day, 'date')}, ${slot.time}` : undefined, who: slot ? this.patient()?.fullName : undefined, confirm: undefined };
    const ready = !!slot && !!this.patient(), left = this.firstOpen();
    const open: Record<Fixed, boolean> = { what: true, when: !!service, who: !!slot, confirm: ready && left < 0 };
    const fixed = (key: Fixed): StepView => ({ key, label: key === 'what' && this.always() ? this.i18n.t('portal.what.branch') : this.store.word(...LABEL[key]), value: value[key], open: open[key] });
    return [...(this.steps()[0] === 'what' ? [fixed('what')] : []), fixed('when'), fixed('who'), ...this.asks().map((s, i) => ({ key: `q${i}`, label: s.title, open: ready && (left < 0 || i <= left) })), fixed('confirm')];
  });

  constructor() {
    effect(() => {
      if (this.service()) this.serviceChoice.set(String(this.service()));
      if (this.with()) this.practitionerId.set(String(this.with()));
    });
    effect((onCleanup) => {
      if (!this.slot()) return;
      const tick = setInterval(() => {
        this.now.set(Date.now());
        if (!this.left() && !this.state.busy()) this.lost(this.i18n.t('portal.hold.over'));
      }, 1000);
      onCleanup(() => clearInterval(tick));
    });
    inject(DestroyRef).onDestroy(() => this.letGo());
  }

  protected go(step: Step, replaceUrl = false): void {
    void this.router.navigate([], { queryParams: { step }, queryParamsHandling: 'merge', replaceUrl });
  }
  /** Another service or place: the time that was kept is no longer the right one. */
  protected chooseBranch(id: string): void {
    if (id !== this.branchId()) {
      this.letGo();
      this.branchChoice.set(id);
    }
    if (this.always()) this.go('when');
  }
  protected chooseService(id: string): void {
    if (id !== this.serviceId()) this.letGo();
    this.serviceChoice.set(id);
    this.go('when');
  }
  protected choosePractitioner(id: string): void {
    this.letGo();
    this.practitionerId.set(id);
  }

  protected async pick({ day, time }: Picked): Promise<void> {
    if (this.holding()) return;
    this.holding.set(true);
    this.notice.set('');
    try {
      await this.take(day, time, this.practitioner()?.id ?? null);
      this.go(this.patient() ? this.after('who') : 'who');
    } catch (e) {
      this.notice.set((e as Error).message);
      this.asked.update((n) => n + 1);
    } finally {
      this.holding.set(false);
    }
  }
  private async take(day: string, time: string, practitionerId: string | null): Promise<void> {
    const hold = await this.api.hold({ branchId: this.branchId(), serviceId: this.serviceId(), practitionerId, day, time, hold: this.slot()?.hold ?? null });
    this.now.set(Date.now());
    this.holdEnds.set(Date.now() + hold.seconds * 1000);
    this.slot.set({ ...hold, day, time });
    this.key = crypto.randomUUID();
  }
  /** Five minutes more, for whoever needs longer to type (WCAG 2.2.1). */
  protected async keep(): Promise<void> {
    const slot = this.slot();
    if (!slot || this.holding()) return;
    this.holding.set(true);
    try {
      await this.take(slot.day, slot.time, slot.practitionerId);
    } catch (e) {
      this.lost((e as Error).message);
    } finally {
      this.holding.set(false);
    }
  }
  protected choosePerson(id: string): void {
    this.personChoice.set(id);
    this.adding.set(false);
    this.go(this.after('who'));
  }
  protected async added(id: string): Promise<void> {
    this.me.set(await this.api.me());
    this.choosePerson(id);
  }
  protected answer(id: string, value: string): void {
    this.answers.update((a) => ({ ...a, [id]: value }));
  }
  protected after = (step: Step): Step => this.steps()[this.steps().indexOf(step) + 1];
  protected before = (): Step => this.steps()[this.number() - 2];
  protected next(): void {
    const open = !!this.question()?.questions.some((q) => q.required && !this.answers()[q.id]?.trim());
    this.missed.set(open);
    if (!open) this.go(this.after(this.at()));
  }
  protected async confirm(): Promise<void> {
    const slot = this.slot();
    if (!slot) return;
    const visit = await this.state.submit(async () => {
      try {
        return await this.api.book(this.key, { hold: slot.hold, patientId: this.patientId(), note: this.form.getRawValue().note.trim() || null, answers: Object.fromEntries(this.given().map((g) => [g.id, g.answer])) });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'questions_changed') { // the clinic changed them a moment ago
          await this.store.load();
          this.answers.set({});
          this.notice.set(e.message);
          this.go(this.after('who'), true);
          return null;
        }
        // Everything but the time stays as it was (docs 5.3).
        if (!(e instanceof ApiError) || !['hold_expired', 'slot_taken'].includes(e.code)) throw e;
        this.lost(e.message);
        return null;
      }
    });
    if (!visit) return;
    this.slot.set(null); // it is an appointment now: nothing to give back
    this.done.set(visit);
  }

  private lost(message: string): void {
    this.slot.set(null);
    this.notice.set(message);
    this.asked.update((n) => n + 1);
    this.go('when', true);
  }
  private letGo(): void {
    const slot = this.slot();
    this.slot.set(null);
    if (slot) void this.api.release(slot.hold).catch(() => undefined); // it ends by itself too
  }
}
