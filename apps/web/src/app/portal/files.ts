import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PortalDocument, PortalPrescription } from '@rivecore/contracts';
import { Dialog, Icon, Pager } from '@rivecore/ui';
import { I18n, listPages, TranslatePipe } from '@rivecore/web-core';
import { PortalApi } from './portal-api';
import { DayPipe, DOCUMENT_LABEL, fileName, RX_STATUS, saveFile, sizeText } from './portal-text';
import { PortalStore } from './portal.store';
import { RxDownload } from './rx-download';
import type { Unlock } from './unlock';

/** Prescriptions and released files, each one tap away from being looked at or kept (PP-6, PP-12). Newest first. */
@Component({
  selector: 'rc-portal-files',
  imports: [DayPipe, Dialog, Icon, Pager, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul>
      @for (f of pages.rows(); track f.id) {
        <li><span class="kind" [class.picture]="f.picture" aria-hidden="true"><rc-icon [name]="f.rx ? 'pill' : f.picture ? 'image' : 'file'" /></span>
          <div class="what"><strong>{{ f.name }}</strong><small>{{ f.label | t }}, {{ f.day | day: 'short' }}{{ f.extra }}@if (owners(); as o) {<br />{{ o.get(f.id) }}}</small></div>
          <span class="do">
            @if (f.rx) {<a class="rc-btn rc-btn-quiet" [routerLink]="store.base() + '/records/rx/' + f.id" [attr.aria-label]="'portal.records.openRx' | t: { day: f.day | day: 'short' }">{{ 'portal.files.view' | t }}</a>}
            @else if (f.picture) {<button type="button" class="rc-btn rc-btn-quiet" [attr.aria-label]="'portal.files.viewThis' | t: { name: f.name }" (click)="unlock().run(look.bind(this, f.id))">{{ 'portal.files.view' | t }}</button>}
            <button type="button" class="rc-btn get" [disabled]="busy() === f.id" [attr.aria-busy]="busy() === f.id" [attr.aria-label]="'portal.records.download' | t: { name: f.rx ? (('portal.files.rx' | t) + ', ' + (f.day | day: 'short')) : f.name }" (click)="unlock().run(keep.bind(this, f.id))"><rc-icon name="download" /><span>{{ 'portal.files.download' | t }}</span></button>
          </span></li>
      }
    </ul><rc-pager [of]="pages" />
    <rc-dialog #dialog [heading]="shown()?.title ?? ''" (closed)="forget()">
      @if (shown(); as d) {<img [src]="d.url" [alt]="d.title" />}
      <ng-container rcDialogActions><button type="button" class="rc-btn" (click)="dialog.close()">{{ 'portal.files.close' | t }}</button>
        @if (shown(); as d) {<a class="rc-btn rc-btn-primary" [href]="d.url" [download]="d.name"><rc-icon name="download" />{{ 'portal.files.download' | t }}</a>}</ng-container>
    </rc-dialog>
  `,
  styles: `
    ul { display: grid; gap: var(--rc-space-3); margin: 0; padding: 0; list-style: none; }
    li { display: flex; align-items: center; gap: var(--rc-space-4); padding: var(--rc-space-3); border: 1px solid var(--rc-border); border-radius: calc(var(--rc-radius-card) * 0.75); background: var(--rc-surface); transition: border-color var(--rc-duration), transform var(--rc-duration); } li:hover { border-color: var(--rc-brand); }
    .kind { display: grid; place-items: center; flex: none; inline-size: 52px; block-size: 52px; border-radius: var(--rc-radius-card); background: var(--rc-brand-soft); color: var(--rc-brand-strong); font-size: 1.5rem; } .picture { background: var(--site-dark, var(--rc-brand)); color: var(--site-on-dark, var(--rc-text-on-brand)); }
    .what { display: grid; gap: 2px; flex: 1; min-inline-size: 0; overflow-wrap: anywhere; } small { color: var(--rc-text-muted); font-size: var(--rc-text-sm); }
    .do { display: flex; flex: none; gap: var(--rc-space-1); } .do .rc-btn { border-radius: var(--rc-radius-pill); color: var(--rc-text); }
    img { display: block; inline-size: 100%; max-block-size: 62vh; border-radius: var(--rc-radius); background: #000; object-fit: contain; }
    @media (max-width: 560px) { li { flex-wrap: wrap; } .what { flex-basis: calc(100% - 52px - var(--rc-space-4)); } .do { flex: 1 0 100%; } .do .rc-btn { flex: 1; border-color: var(--rc-border-strong); } }
  `,
})
export class PortalFiles {
  readonly prescriptions = input.required<PortalPrescription[]>();
  readonly documents = input.required<PortalDocument[]>();
  /** Asks for a code first when the last one is too old. */
  readonly unlock = input.required<Unlock>();
  /** Whose each one is, where an account looks after several people. */
  readonly owners = input<Map<string, string> | null>(null);
  readonly most = input(Infinity);
  protected readonly store = inject(PortalStore);
  private readonly api = inject(PortalApi);
  private readonly paper = inject(RxDownload);
  private readonly i18n = inject(I18n);
  private readonly all = computed(() => [
    ...this.prescriptions().map((r) => ({
      id: r.id, rx: true, picture: false, day: r.day, label: 'portal.files.rx', extra: `, ${r.practitioner}, ${this.i18n.t(RX_STATUS[r.status])}`,
      name: r.items.length > 2 ? this.i18n.t('portal.files.andMore', { names: r.items.slice(0, 2).map((i) => i.name).join(', '), n: r.items.length - 2 }) : r.items.map((i) => i.name).join(', ') || r.number,
    })),
    ...this.documents().map((d) => ({ id: d.id, rx: false, picture: d.mime.startsWith('image/'), day: d.day, label: DOCUMENT_LABEL[d.category], extra: `, ${sizeText(d.sizeBytes)}`, name: d.title })),
  ].sort((a, b) => b.day.localeCompare(a.day)).slice(0, this.most()));
  protected readonly pages = listPages(() => this.all());

  protected readonly busy = signal('');
  protected async keep(id: string): Promise<void> {
    this.busy.set(id);
    try {
      const d = this.documents().find((x) => x.id === id);
      if (d) saveFile(await this.api.file(id), fileName(d.title, d.mime));
      else await this.paper.save(await this.api.prescription(id));
    } finally {
      this.busy.set('');
    }
  }

  // ---- Looking at a picture. It leaves the memory with the window that showed it.
  private readonly dialog = viewChild.required<Dialog>('dialog');
  protected readonly shown = signal<{ title: string; name: string; url: string } | null>(null);
  constructor() {
    inject(DestroyRef).onDestroy(() => this.forget());
  }
  protected async look(id: string): Promise<void> {
    const d = this.documents().find((x) => x.id === id);
    if (!d) return;
    this.shown.set({ title: d.title, name: fileName(d.title, d.mime), url: URL.createObjectURL(await this.api.file(id)) });
    this.dialog().open();
  }
  protected forget(): void {
    const url = this.shown()?.url;
    if (url) URL.revokeObjectURL(url);
    this.shown.set(null);
  }
}
