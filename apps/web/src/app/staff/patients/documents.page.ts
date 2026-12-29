import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { type Consent, CONSENT_KINDS, type ConsentKind, DOCUMENT_CATEGORIES, type DocumentCategory, type PatientDocument } from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, listPages, TranslatePipe } from '@rivecore/web-core';
import { injectSaved, orNull } from '../forms';
import { FILE_TYPES, MAX_FILE_MB, PatientApi } from '../patient-api';
import { PortalDeskApi } from '../portal-api';
import { CONSENT_LABEL, DOCUMENT_LABEL, today } from './patient-text';
import { PatientStore } from './patient.store';

const CLINICAL: readonly DocumentCategory[] = ['clinical', 'lab_result', 'imaging', 'referral'];

/** Papers and pictures of the patient, and what they agreed to. */
@Component({
  selector: 'rc-patient-documents',
  imports: [Alert, DatePipe, Dialog, Field, Icon, InputDirective, LoadState, Pager, ReactiveFormsModule, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './documents.page.html',
  styles: `.preview { max-inline-size: 100%; max-block-size: 60vh; margin-inline: auto; } .head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--rc-space-3); }`,
})
export default class DocumentsPage {
  protected readonly store = inject(PatientStore);
  private readonly api = inject(PatientApi);
  private readonly portal = inject(PortalDeskApi);
  private readonly notices = injectSaved();
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly categories = DOCUMENT_CATEGORIES;
  protected readonly categoryLabel = DOCUMENT_LABEL;
  protected readonly consentKinds = CONSENT_KINDS;
  protected readonly consentLabel = CONSENT_LABEL;
  protected readonly fileTypes = FILE_TYPES;
  protected readonly maxMb = MAX_FILE_MB;
  protected readonly documents = resource({ params: () => this.store.id() || undefined, loader: ({ params }) => this.api.documents(params) });
  protected readonly pages = listPages(() => (this.documents.hasValue() ? this.documents.value() : []));
  protected readonly forms = computed(() => (this.documents.hasValue() ? this.documents.value().filter((d) => d.category === 'consent') : []));

  // ---- Adding one
  private readonly addDialog = viewChild.required<Dialog>('addDialog');
  private file: File | null = null;
  protected readonly document = this.fb.group({ file: ['', Validators.required], title: ['', Validators.required], category: ['' as DocumentCategory | '', Validators.required], dated: ['', Validators.required], share: [false] });
  protected readonly documentState = new FormState(this.document);
  /** Chosen category is one this person will not see afterwards. */
  protected hides = (category: string) => !this.store.patient()?.clinical && CLINICAL.includes(category as DocumentCategory);

  protected startAdd(input: HTMLInputElement): void {
    this.file = null;
    input.value = '';
    this.document.reset({ dated: today() });
    this.documentState.reset();
    this.addDialog().open();
  }
  protected choose(file: File | undefined): void {
    this.file = file ?? null;
    const c = this.document.controls;
    c.file.setValue(file?.name ?? '');
    c.file.markAsTouched();
    if (file && !c.title.value) c.title.setValue(file.name.replace(/\.[^.]+$/, '').slice(0, 160));
  }
  protected async add(): Promise<void> {
    const { title, category, dated, share } = this.document.getRawValue();
    const saved = await this.documentState.submit(async () =>
      this.api.addDocument(this.store.id(), { fileId: await this.api.upload(this.file as File), title, category: category as DocumentCategory, dated }));
    if (!saved) return;
    this.addDialog().close();
    // It is in the record by now, whatever becomes of the sharing.
    if (share && !this.hides(category)) await this.portal.release(saved.id, true).then(this.notices.saved, this.notices.failed);
    else this.notices.saved();
    this.documents.reload();
  }

  // ---- Looking at one
  private readonly viewDialog = viewChild.required<Dialog>('viewDialog');
  protected readonly viewed = signal<PatientDocument | null>(null);
  protected readonly src = signal('');
  protected readonly problem = signal('');
  protected readonly fileName = computed(() => {
    const d = this.viewed();
    return d ? `${d.title.replace(/[\\/:*?"<>|]/g, ' ')}.${d.mime === 'application/pdf' ? 'pdf' : d.mime.replace('image/', '').replace('jpeg', 'jpg')}` : '';
  });
  constructor() {
    inject(DestroyRef).onDestroy(() => this.forget());
  }
  protected async view(d: PatientDocument): Promise<void> {
    this.viewed.set(d);
    this.problem.set('');
    this.viewDialog().open();
    try {
      const blob = await this.api.file(`documents/${d.id}/file`);
      if (blob && this.viewed() === d) this.src.set(URL.createObjectURL(blob));
    } catch (e) {
      this.problem.set((e as Error).message);
    }
  }
  /** The picture leaves the memory with the window that showed it. */
  protected forget(): void {
    if (this.src()) URL.revokeObjectURL(this.src());
    this.src.set('');
    this.viewed.set(null);
  }
  protected async archive(d: PatientDocument): Promise<void> {
    try {
      await this.api.archiveDocument(d.id);
      this.viewDialog().close();
      this.notices.saved();
      this.documents.reload();
    } catch (e) {
      this.problem.set((e as Error).message);
    }
  }

  /** Shows it in the patient's portal, or takes it out again. */
  protected async release(d: PatientDocument, box: HTMLInputElement): Promise<void> {
    try {
      await this.portal.release(d.id, box.checked);
      this.notices.saved();
    } catch (e) {
      box.checked = d.released;
      this.notices.failed(e);
    }
    this.documents.reload();
  }

  // ---- Consents
  private readonly consentDialog = viewChild.required<Dialog>('consentDialog');
  protected readonly consent = this.fb.group({ kind: ['treatment' as ConsentKind], givenOn: ['', Validators.required], givenBy: [''], documentId: [''] });
  protected readonly consentState = new FormState(this.consent);
  protected startConsent(): void {
    this.consent.reset({ givenOn: today() });
    this.consentState.reset();
    this.consentDialog().open();
  }
  protected async give(): Promise<void> {
    const { kind, givenOn, givenBy, documentId } = this.consent.getRawValue();
    if (!(await this.consentState.submit(() => this.api.giveConsent(this.store.id(), { kind, givenOn, givenBy: orNull(givenBy), documentId: orNull(documentId) })))) return;
    this.consentDialog().close();
    this.notices.saved();
    this.store.data.reload();
  }
  private readonly withdrawDialog = viewChild.required<Dialog>('withdrawDialog');
  protected readonly withdrawing = signal<Consent | null>(null);
  protected askWithdraw(c: Consent): void {
    this.withdrawing.set(c);
    this.withdrawDialog().open();
  }
  protected async withdraw(): Promise<void> {
    const c = this.withdrawing();
    this.withdrawDialog().close();
    if (c) await this.api.withdrawConsent(c.id).then(this.notices.saved, this.notices.failed);
    this.store.data.reload();
  }
}
