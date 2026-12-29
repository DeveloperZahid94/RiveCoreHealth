import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { DentalChart, DentalRecord } from '@rivecore/contracts';
import { marksOn, surfacesText, toothLabel } from '@rivecore/domain';
import { Alert, Dialog, Field, Icon, InputDirective } from '@rivecore/ui';
import { FormState, I18n, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchStore } from '../branch.store';
import { DentalApi } from '../dental-api';
import { injectSaved } from '../forms';
import { FILE_TYPES, MAX_FILE_MB, PatientApi } from '../patient-api';
import { today } from '../patients/patient-text';
import { PatientStore } from '../patients/patient.store';
import { PortalDeskApi } from '../portal-api';
import { PrivateImage } from '../private-image';
import { toothName } from './dental-text';

/** One tooth: what it has, what it had, and its pictures. */
@Component({
  selector: 'rc-tooth-details',
  imports: [Alert, DayPipe, Dialog, Field, Icon, InputDirective, PrivateImage, ReactiveFormsModule, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <h3>{{ name() }}</h3>
    @for (g of groups(); track g.label) {
      @if (g.records.length) {
        <section><h4>{{ g.label | t }}</h4><ul>
          @for (r of g.records; track r.id) {
            <li><span><strong>{{ words(r) }}</strong>@if (r.note) {<br />{{ r.note }}}<br /><span class="rc-muted">{{ r.day | day }}, {{ r.by }}@if (r.removedOn) {<br />{{ 'staff.dental.removed' | t: { day: (r.removedOn | day), reason: r.removedFor ?? '' } }}}</span></span>
              @if (r.encounterId) {<a class="rc-btn" [routerLink]="['/visits', r.encounterId]" [attr.aria-label]="('staff.dental.visit' | t) + ': ' + words(r)">{{ 'staff.dental.visit' | t }}</a>}
              @if (writes() && !r.removedOn && !day()) {<button type="button" class="rc-btn" [attr.aria-label]="('staff.dental.remove' | t) + ': ' + words(r)" (click)="askRemove(r)">{{ 'staff.dental.remove' | t }}</button>}</li>
          }</ul></section>
      }
    }
    @if (!records().length) {<p class="rc-muted">{{ 'staff.dental.nothing' | t }}</p>}
    <section><h4>{{ 'staff.dental.images' | t }}</h4>
      <div class="rc-row">
        @for (i of images(); track i.id) {
          @if (i.mime === 'application/pdf') {<a class="rc-btn" [routerLink]="['/patients', store.id(), 'documents']"><rc-icon name="file" />{{ i.title }}</a>}
          @else {<button type="button" class="image" [attr.aria-label]="'staff.openLabel' | t: { name: i.title + ' ' + (i.dated | day) }" (click)="look(i)"><rc-private-image [path]="'documents/' + i.id + '/file'" empty="file" /><span>{{ i.title }}&ngsp;<br /><span class="rc-muted">{{ i.dated | day }}</span></span></button>}
        }
        @if (store.manages()) {<button type="button" class="rc-btn" (click)="startImage(file)"><rc-icon name="plus" />{{ 'staff.dental.addImage' | t }}</button>}
      </div></section>

    <rc-dialog #viewDialog [heading]="viewed()?.title ?? ''" (closed)="viewed.set(null)">
      @if (viewed(); as i) {<rc-private-image class="large" [path]="'documents/' + i.id + '/file'" [alt]="i.title" empty="file" />}
      <button rcDialogActions type="button" class="rc-btn" (click)="viewDialog.close()">{{ 'staff.close' | t }}</button>
    </rc-dialog>
    <rc-dialog #removeDialog [heading]="'staff.dental.removeTitle' | t">
      <form id="tooth-remove" class="rc-stack" [formGroup]="removal" (ngSubmit)="remove()" novalidate>
        @if (removalState.summary()) {<rc-alert [requestId]="removalState.requestId()">{{ removalState.summary() }}</rc-alert>}
        <p>{{ 'staff.dental.removeText' | t }}</p>
        <rc-field [label]="'staff.dental.reason' | t" [error]="removalState.error('reason')" [required]="true"><input rcInput formControlName="reason" maxlength="300" autocomplete="off" /></rc-field>
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="removeDialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="tooth-remove" class="rc-btn rc-btn-danger" [disabled]="removalState.busy()">{{ 'staff.dental.remove' | t }}</button>
    </rc-dialog>
    <rc-dialog #imageDialog [heading]="'staff.dental.addImage' | t">
      <form id="tooth-image" class="rc-stack" [formGroup]="image" (ngSubmit)="addImage(file.files?.[0])" novalidate>
        @if (imageState.summary()) {<rc-alert [requestId]="imageState.requestId()">{{ imageState.summary() }}</rc-alert>}
        <rc-field [label]="'staff.dental.file' | t" [hint]="'staff.dental.fileHint' | t: { mb: maxMb }" [error]="imageState.error('file')" [required]="true"><input rcInput #file type="file" [accept]="fileTypes" (change)="image.controls.file.setValue(file.files?.[0]?.name ?? '')" /></rc-field>
        <rc-field [label]="'staff.dental.imageName' | t" [error]="imageState.error('title')" [required]="true"><input rcInput formControlName="title" maxlength="160" autocomplete="off" /></rc-field>
        <rc-field [label]="'staff.dental.taken' | t" [error]="imageState.error('dated')" [required]="true"><input rcInput type="date" formControlName="dated" /></rc-field>
        @if (store.online()) {<label class="rc-check"><input type="checkbox" formControlName="share" />{{ 'staff.documents.share' | t }}</label>}
      </form>
      <button rcDialogActions type="button" class="rc-btn" (click)="imageDialog.close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="submit" form="tooth-image" class="rc-btn rc-btn-primary" [disabled]="imageState.busy()" [attr.aria-busy]="imageState.busy()">{{ 'staff.save' | t }}</button>
    </rc-dialog>
  `,
  styles: `
    h3 { font-size: var(--rc-text-md); } h3::first-letter { text-transform: uppercase; } h4 { margin-block-end: var(--rc-space-2); font-size: var(--rc-text-sm); }
    ul { display: grid; gap: var(--rc-space-2); margin: 0; padding: 0; list-style: none; } li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-2); } li > span { flex: 1 1 12rem; overflow-wrap: anywhere; }
    .image { display: flex; align-items: center; gap: var(--rc-space-2); padding: var(--rc-space-1); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); color: inherit; font: inherit; text-align: start; cursor: pointer; }
    .large { inline-size: 100%; block-size: auto; min-block-size: 12rem; background: none; }
  `,
})
export class ToothDetails {
  readonly chart = input.required<DentalChart>();
  readonly tooth = input.required<number>();
  readonly day = input<string | null>(null);
  readonly writes = input(false);
  readonly changed = output();
  protected readonly store = inject(PatientStore);
  private readonly api = inject(DentalApi);
  private readonly files = inject(PatientApi);
  private readonly branch = inject(BranchStore);
  private readonly i18n = inject(I18n);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly notices = injectSaved();
  private readonly portal = inject(PortalDeskApi);
  protected readonly fileTypes = FILE_TYPES;
  protected readonly maxMb = MAX_FILE_MB;

  protected readonly name = computed(() => `${toothLabel(this.tooth(), this.chart().numbering)}, ${toothName(this.i18n, this.tooth())}`);
  protected readonly records = computed(() => { const day = this.day(); return this.chart().records.filter((r) => r.tooth === this.tooth() && (!day || r.day <= day)).reverse(); });
  protected readonly images = computed(() => this.chart().images.filter((i) => i.teeth.includes(this.tooth())));
  protected readonly groups = computed(() => {
    const now = new Set((marksOn(this.chart().records, this.chart().conditions, this.day()).get(this.tooth()) ?? []).map((m) => m.id));
    return [{ label: 'staff.dental.has', records: this.records().filter((r) => now.has(r.id)) }, { label: 'staff.dental.had', records: this.records().filter((r) => !now.has(r.id)) }];
  });
  protected words = (r: DentalRecord) => [this.chart().conditions.find((c) => c.code === r.code)?.name ?? r.code, surfacesText(r.tooth, r.surfaces)].filter(Boolean).join(' ');

  private readonly viewDialog = viewChild.required<Dialog>('viewDialog');
  protected readonly viewed = signal<DentalChart['images'][number] | null>(null);
  protected look(i: DentalChart['images'][number]): void {
    this.viewed.set(i);
    this.viewDialog().open();
  }

  private readonly removeDialog = viewChild.required<Dialog>('removeDialog');
  private removing = '';
  protected readonly removal = this.fb.group({ reason: ['', Validators.required] });
  protected readonly removalState = new FormState(this.removal);
  protected askRemove(r: DentalRecord): void {
    this.removing = r.id;
    this.removal.reset();
    this.removalState.reset();
    this.removeDialog().open();
  }
  protected async remove(): Promise<void> {
    const branch = this.branch.id();
    if (!branch || (await this.removalState.submit(() => this.api.removeRecord(this.removing, branch, this.removal.getRawValue().reason))) === undefined) return;
    this.removeDialog().close();
    this.done();
  }

  private readonly imageDialog = viewChild.required<Dialog>('imageDialog');
  protected readonly image = this.fb.group({ file: ['', Validators.required], title: ['', Validators.required], dated: ['', Validators.required], share: [false] });
  protected readonly imageState = new FormState(this.image);
  protected startImage(file: HTMLInputElement): void {
    file.value = '';
    this.image.reset({ dated: today(), title: this.i18n.t('staff.dental.imageOf', { tooth: toothLabel(this.tooth(), this.chart().numbering) }) });
    this.imageState.reset();
    this.imageDialog().open();
  }
  protected async addImage(file: File | undefined): Promise<void> {
    const { title, dated, share } = this.image.getRawValue(), teeth = [this.tooth()];
    const saved = await this.imageState.submit(async () => this.files.addDocument(this.store.id(), { fileId: await this.files.upload(file as File), title, dated, category: 'imaging', teeth }));
    if (!saved) return;
    this.imageDialog().close();
    if (share) await this.portal.release(saved.id, true).catch(this.notices.failed);
    this.done();
  }
  private done(): void {
    this.notices.saved();
    this.changed.emit();
  }
}
