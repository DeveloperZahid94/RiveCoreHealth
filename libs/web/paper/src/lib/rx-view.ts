import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, signal } from '@angular/core';
import { Alert, Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { pdfOf } from './pdf';
import { drawRx, type RxPaper } from './rx-paper';

/** What stands on a prescription, as text. */
@Component({
  selector: 'rc-rx-words',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = paper(); @let w = p.words;
    <p><strong>{{ p.head.legalName ?? p.head.clinic }}</strong><br /><span class="lines">{{ place() }}</span></p>
    <h1>{{ p.title }}</h1>
    @if (p.warning) {<p class="void">{{ p.warning }}</p>}
    <dl>@for (f of p.facts; track f[0]) {<dt>{{ f[0] }}</dt><dd>{{ f[1] }}</dd>}</dl>
    <h2>{{ w.medicines }}</h2>
    <ol>@for (m of p.medicines; track $index) {<li><strong>{{ m.name }}</strong>@if (m.how) {<br />{{ m.how }}}@for (n of m.notes; track $index) {<br />{{ n }}}</li>}</ol>
    @if (p.note) {<p class="lines">{{ p.note }}</p>}
    @if (p.teeth?.list?.length) {<h2>{{ w.teeth }}</h2><dl>@for (t of p.teeth!.list; track t.label) {<dt>{{ t.label }}, {{ t.name }}</dt><dd>{{ t.notes }}</dd>}</dl>}
    @if (p.plans.length) {<h2>{{ w.plan }}</h2>@for (one of p.plans; track $index) {
      @if (one.name && one.name !== w.plan) {<h3>{{ one.name }}</h3>}
      <ul>@for (i of one.items; track $index) {<li>{{ i.name }}@if (i.tooth) {, {{ w.tooth }} {{ i.tooth }}}@if (one.total !== null) {: {{ i.price }}}@if (i.done) { ({{ w.done }})}</li>}</ul>
      @if (one.total !== null) {<p><strong>{{ w.total }}: {{ one.total }}</strong></p>}
    }}
    <p><strong>{{ p.head.practitioner }}</strong>@if (p.head.registrationNo) {<br />{{ p.head.registrationNo }}}</p>
    @if (p.head.note) {<p class="rc-muted">{{ p.head.note }}</p>}
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--rc-space-4); overflow-wrap: anywhere; } h1 { font-size: var(--rc-text-xl); } h2 { font-size: var(--rc-text-md); } h3 { font-size: var(--rc-text-sm); } p, ol, ul, dl { margin: 0; } ol, ul { display: grid; gap: var(--rc-space-3); padding-inline-start: var(--rc-space-6); } .lines { white-space: pre-line; }
    dt { color: var(--rc-text-muted); font-size: var(--rc-text-sm); } dd { margin: 0 0 var(--rc-space-2); font-weight: 600; } .void { padding: var(--rc-space-3); border: 2px solid var(--rc-danger); color: var(--rc-danger); font-weight: 700; }
  `,
})
export class RxWords {
  readonly paper = input.required<RxPaper>();
  protected readonly place = computed(() => [this.paper().head.branch, this.paper().head.address, this.paper().head.phone].filter(Boolean).join('\n'));
}

/** The first page as a picture, or all of them, to choose a design by: `<rc-rx-picture [paper]="…" [dots]="50" />` */
@Component({
  selector: 'rc-rx-picture',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (s of src(); track s) {<img [src]="s" alt="" />} @empty {<span class="rc-skeleton"></span>}`,
  styles: `:host { display: block; } img, span { display: block; inline-size: 100%; aspect-ratio: 595 / 842; border-radius: 4px; box-shadow: var(--rc-shadow-1); } img + img { margin-block-start: var(--rc-space-3); }`,
})
export class RxPicture {
  readonly paper = input.required<RxPaper>();
  readonly dots = input(50);
  readonly all = input(false);
  protected readonly src = signal<string[]>([]);
  constructor() {
    let turn = 0;
    effect(() => {
      const mine = ++turn, all = this.all();
      drawRx(this.paper(), this.dots()).then((pages) => mine === turn && this.src.set((all ? pages : pages.slice(0, 1)).map((p) => p.toDataURL('image/jpeg', 0.9))), () => undefined); // the name of the design is there
    });
    inject(DestroyRef).onDestroy(() => (turn = -1));
  }
}

/**
 * A prescription in the clinic's design: on a wide screen and in print as it comes out of the printer, on a phone its words. The
 * words are always there for people who do not see the picture.
 *   <rc-rx-view [paper]="…" file="Prescription RX-12"><a rxActions …>Back</a></rc-rx-view>
 */
@Component({
  selector: 'rc-rx-view',
  imports: [Alert, Icon, RxWords, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.failed]': 'failed()' },
  template: `
    <div class="tools rc-row"><ng-content select="[rxActions]" />
      <button type="button" class="rc-btn rc-btn-primary" [disabled]="busy()" [attr.aria-busy]="busy()" (click)="save()"><rc-icon name="download" />{{ 'paper.download' | t }}</button>
      <button type="button" class="rc-btn" [disabled]="busy()" (click)="print()">{{ 'paper.print' | t }}</button></div>
    @if (failed()) {<rc-alert kind="warning">{{ 'paper.failed' | t }}</rc-alert>}
    <div class="pages" aria-hidden="true">@for (p of pages(); track p) {<img [src]="p" alt="" />} @empty {@if (!failed()) {<span class="rc-skeleton"></span>}}</div>
    <div class="words"><rc-rx-words [paper]="paper()" /></div>
  `,
  styles: `
    :host { display: block; } .tools { margin-block-end: var(--rc-space-4); }
    .pages { display: grid; gap: var(--rc-space-4); max-inline-size: 50rem; } .pages img, .rc-skeleton { display: block; inline-size: 100%; aspect-ratio: 595 / 842; border-radius: 6px; box-shadow: var(--rc-shadow-2); } .failed .pages { display: none; }
    .words { padding: var(--rc-space-4); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); }
    @media screen and (min-width: 701px) { :host(:not(.failed)) .words { position: absolute; overflow: hidden; inline-size: 1px; block-size: 1px; padding: 0; border: 0; clip-path: inset(50%); } }
    @media screen and (max-width: 700px) { .pages { display: none; } }
    @media print { @page { size: A4; margin: 0; } .tools, :host(:not(.failed)) .words { display: none; } .pages { display: block; max-inline-size: none; } .pages img { inline-size: 210mm; block-size: 296.6mm; border-radius: 0; box-shadow: none; break-after: page; } .pages img:last-child { break-after: auto; } }
  `,
})
export class RxView {
  readonly paper = input.required<RxPaper>();
  /** Name of the file, without its ending. */
  readonly file = input.required<string>();
  protected readonly pages = signal<string[]>([]);
  protected readonly failed = signal(false);
  protected readonly busy = signal(true);
  private drawn: HTMLCanvasElement[] = [];

  constructor() {
    const clear = () => { this.pages().forEach((u) => URL.revokeObjectURL(u)); this.pages.set([]); };
    let turn = 0;
    effect(() => {
      const paper = this.paper(), mine = ++turn;
      this.busy.set(true); this.failed.set(false);
      drawRx(paper).then(async (drawn) => {
        const blobs = await Promise.all(drawn.map((c) => new Promise<Blob | null>((done) => c.toBlob(done))));
        if (mine !== turn) return;
        this.drawn = drawn;
        clear();
        this.pages.set(blobs.flatMap((b) => (b ? [URL.createObjectURL(b)] : [])));
      }).catch(() => mine === turn && this.failed.set(true)).finally(() => mine === turn && this.busy.set(false));
    });
    inject(DestroyRef).onDestroy(() => { turn = -1; clear(); });
  }
  protected async save(): Promise<void> {
    saveFile(await pdfOf(this.drawn, this.file()), `${this.file().replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').trim()}.pdf`);
  }
  protected print = () => window.print();
}

/** Gives the browser a file to keep. */
export function saveFile(file: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
