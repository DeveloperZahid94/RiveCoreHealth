import { ChangeDetectionStrategy, Component, computed, inject, input, resource, signal, viewChild } from '@angular/core';
import { FormGroup } from '@angular/forms';
import {
  SIMPLE_SECTIONS, SITE_BLOCKS, SITE_LOOKS, SITE_TEXTS, SITE_VIDEO_MB, SITE_WORK_MAX, type SiteBlock, type SiteBlockKind, type SiteChoice, type SiteLook, type SitePicture, type SitePlace, type SiteSection, siteSections, type SiteSectionKey, type SiteSettings, type SiteText,
} from '@rivecore/contracts';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, TabPage, TabPages } from '@rivecore/ui';
import { ApiError, FormState, I18n, protectUnsaved, ToastService, TranslatePipe } from '@rivecore/web-core';
import { LOOK_LABEL, sitePicture, TEXT_LABEL, useSiteTexts } from './site-words';
import { SiteThumb } from './site-thumb';
import { stillOf } from './still-of';

/** Where the website comes from and goes to: the clinic's own settings, or one clinic in the console. */
export interface SiteSource {
  load(): Promise<{ site: SiteSettings; choice: SiteChoice; pictures: SitePicture[] }>;
  /** After it, `load` is asked again. */
  save(site: SiteSettings): Promise<unknown>;
  pictures(): Promise<SitePicture[]>;
  upload(file: File): Promise<{ id: string }>;
  uploadVideo(file: File): Promise<{ id: string }>;
  /** What is seen of a video before it plays. */
  poster(video: string, picture: Blob): Promise<unknown>;
  describe(id: string, alt: string): Promise<unknown>;
  remove(id: string): Promise<unknown>;
  picture(id: string): Promise<Blob>;
}
type Part = SiteSection & { name: string; kind: string | null };

const PART: Record<SiteSectionKey, string> = { treatments: 'site.part.treatments', technology: 'site.part.technology', work: 'site.part.work', change: 'site.part.change', promises: 'site.part.promises', about: 'site.part.about', team: 'site.part.team', reviews: 'site.part.reviews', contact: 'site.part.contact', closing: 'site.part.closing' };
const KIND: Record<SiteBlockKind, string> = { story: 'site.kind.story', gallery: 'site.kind.gallery', faq: 'site.kind.faq' };
const PLACE: Record<SitePlace, string> = { hero: 'site.place.hero', technology: 'site.place.technology', before: 'site.place.before', after: 'site.place.after', about: 'site.place.about', promise1: 'site.place.promise1', promise2: 'site.place.promise2', promise3: 'site.place.promise3' };
const TEXTS: Record<string, SiteText[]> = {
  top: ['headline', 'intro'], treatments: ['treatmentsTitle'], technology: ['techTitle', 'techText'], change: ['smileTitle', 'smileText'],
  promises: ['promise1Title', 'promise1Text', 'promise2Title', 'promise2Text', 'promise3Title', 'promise3Text'], work: ['workTitle', 'workText'], about: ['aboutTitle', 'aboutText'], team: ['teamTitle'], contact: ['contactTitle', 'contactText'], closing: ['closing', 'closingText'],
};
const PLACES: Record<string, SitePlace[]> = { top: ['hero'], technology: ['technology'], change: ['before', 'after'], promises: ['promise1', 'promise2', 'promise3'], about: ['about'] };
const FROM: Record<string, string> = { treatments: 'site.from.treatments', work: 'site.from.work', about: 'site.from.about', team: 'site.from.team', reviews: 'site.from.reviews', contact: 'site.from.contact' };

/** The whole website of a clinic (docs 5.11): design, parts, words and pictures. `<rc-site-editor [source]="source" />` */
@Component({
  selector: 'rc-site-editor',
  imports: [Alert, Dialog, Field, Icon, InputDirective, LoadState, SiteThumb, TabPage, TabPages, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './site-editor.html',
  styleUrl: './site-editor.scss',
})
export class SiteEditor {
  readonly source = input.required<SiteSource>();
  readonly readonly = input(false);
  private readonly i18n = inject(I18n);
  private readonly toasts = inject(ToastService);
  protected readonly looks = SITE_LOOKS;
  protected readonly kinds = SITE_BLOCKS;
  protected readonly limit = SITE_TEXTS;
  protected readonly preview = sitePicture;
  protected readonly lookLabel = LOOK_LABEL;
  protected readonly textLabel = TEXT_LABEL;
  protected readonly placeLabel = PLACE;
  protected readonly kindLabel = KIND;
  protected readonly from = FROM;
  protected readonly state = new FormState(new FormGroup({}));

  /** What the page works on. It is sent as a whole. */
  protected readonly site = signal<SiteSettings | null>(null);
  protected readonly dirty = signal(false);
  protected readonly pictures = signal<SitePicture[]>([]);
  protected readonly page = resource({
    params: () => this.source(),
    loader: async ({ params }) => {
      const all = await params.load(), { site } = all;
      this.site.set({ ...site, sections: siteSections(site.sections, site.blocks).map((s) => (s.id === 'team' ? { ...s, on: s.on && site.team } : s)) });
      this.pictures.set(all.pictures);
      this.dirty.set(false);
      return all;
    },
  });
  constructor() {
    useSiteTexts();
    protectUnsaved(() => this.dirty());
  }

  // ---- Design
  protected readonly code = computed(() => this.site()?.template ?? (this.page.hasValue() ? this.page.value().choice.current : null));
  protected readonly chosen = computed(() => (this.page.hasValue() ? this.page.value().choice.templates.find((t) => t.code === this.code()) : undefined));
  protected change(part: Partial<SiteSettings>): void {
    this.site.update((s) => s && { ...s, ...part });
    this.dirty.set(true);
  }
  protected template(code: string): void { this.change({ template: code, look: null }); }
  protected look(look: SiteLook | null): void { this.change({ look }); }

  // ---- Parts
  protected readonly parts = computed((): Part[] => {
    const s = this.site();
    if (!s) return [];
    const simple = this.chosen()?.design === 'simple';
    return s.sections.flatMap((x): Part[] => {
      const own = s.blocks.find((b) => b.id === x.id);
      if (own) return [{ ...x, name: own.title || this.i18n.t(KIND[own.kind]), kind: KIND[own.kind] }];
      return !simple || (SIMPLE_SECTIONS as readonly string[]).includes(x.id) ? [{ ...x, name: this.i18n.t(PART[x.id as SiteSectionKey]), kind: null }] : [];
    });
  });
  /** For people who do not see the row move. */
  protected readonly said = signal('');
  protected show(id: string, on: boolean): void { this.change({ sections: this.site()?.sections.map((x) => (x.id === id ? { ...x, on } : x)) }); }
  protected move(at: number, way: 1 | -1): void {
    const from = this.parts()[at], to = this.parts()[at + way], all = [...(this.site()?.sections ?? [])];
    if (!to) return;
    const [one] = all.splice(all.findIndex((s) => s.id === from.id), 1);
    all.splice(all.findIndex((s) => s.id === to.id) + (way > 0 ? 1 : 0), 0, one);
    this.change({ sections: all });
    this.said.set(this.i18n.t('site.moved', { name: from.name, n: at + way + 1 }));
  }

  // ---- One part in a dialog. What is typed counts at once; "Save" on the page sends it.
  private readonly dialog = viewChild.required<Dialog>('part');
  protected readonly open = signal<string | null>(null);
  protected readonly heading = computed(() => (this.open() === 'top' ? this.i18n.t('site.top') : (this.parts().find((p) => p.id === this.open())?.name ?? '')));
  protected readonly block = computed(() => this.site()?.blocks.find((b) => b.id === this.open()));
  /** The simple design has fewer words and pictures. */
  protected readonly texts = computed(() => (TEXTS[this.open() ?? ''] ?? []).filter((k) => this.chosen()?.design !== 'simple' || k !== 'contactText'));
  protected readonly places = computed(() => [
    ...(PLACES[this.open() ?? ''] ?? []).map((id) => ({ id: id as string, name: this.i18n.t(PLACE[id]) })),
    ...(this.open() === 'treatments' && this.chosen()?.design !== 'simple' && this.page.hasValue() ? this.page.value().choice.services : []),
  ]);
  protected edit(id: string): void {
    this.open.set(id);
    this.dialog().open();
  }
  protected word(key: SiteText, value: string): void { this.change({ texts: { ...this.site()?.texts, [key]: value || null } as SiteSettings['texts'] }); }
  protected add(kind: SiteBlockKind): void {
    const s = this.site();
    if (!s) return;
    const id = `own-${crypto.getRandomValues(new Uint32Array(2)).reduce((a, n) => a + n.toString(36), '').slice(0, 12).padEnd(4, '0')}`, sections = [...s.sections], at = sections.findIndex((x) => x.id === 'contact');
    sections.splice(at < 0 ? sections.length : at, 0, { id, on: true });
    this.change({ sections, blocks: [...s.blocks, { id, kind, title: '', text: '', pictures: [], items: kind === 'faq' ? [{ title: '', text: '' }] : [] }] });
    this.edit(id);
  }
  protected write(part: Partial<SiteBlock>): void { this.change({ blocks: this.site()?.blocks.map((b) => (b.id === this.open() ? { ...b, ...part } : b)) }); }
  protected item(at: number, part: Partial<SiteBlock['items'][number]>): void { this.write({ items: this.block()?.items.map((x, i) => (i === at ? { ...x, ...part } : x)) }); }
  protected addItem(): void { this.write({ items: [...(this.block()?.items ?? []), { title: '', text: '' }] }); }
  protected dropItem(at: number): void { this.write({ items: this.block()?.items.filter((_, i) => i !== at) }); }
  protected deletePart(): void {
    const s = this.site(), id = this.open();
    this.dialog().close();
    if (s) this.change({ sections: s.sections.filter((x) => x.id !== id), blocks: s.blocks.filter((b) => b.id !== id) });
  }

  // ---- Our work: photos and videos, in the order of the page
  protected readonly most = SITE_WORK_MAX;
  protected readonly videoMb = SITE_VIDEO_MB;
  protected readonly work = computed(() => (this.site()?.work ?? []).flatMap((id) => this.pictures().find((p) => p.id === id) ?? []));
  protected shift(at: number, way: 1 | -1): void {
    const work = [...(this.site()?.work ?? [])], [one] = work.splice(at, 1);
    work.splice(at + way, 0, one);
    this.change({ work });
    this.said.set(this.i18n.t('site.moved', { name: this.nameOf(this.work()[at + way]), n: at + way + 1 }));
  }
  protected drop(id: string): void { this.change({ work: this.site()?.work.filter((w) => w !== id) }); }
  protected chooseWork(): void { this.forWork.set(true); this.picker().open(); }
  private readonly forWork = signal(false);

  // ---- Choosing a picture: for one place, or up to 12 for an own part
  private readonly picker = viewChild.required<Dialog>('picker');
  protected readonly place = signal<string | null>(null);
  protected readonly many = computed(() => this.forWork() || (this.place() === null && this.block()?.kind === 'gallery'));
  /** Videos stand only among the work. */
  protected readonly offered = computed(() => (this.forWork() ? this.pictures() : this.pictures().filter((p) => !p.video)));
  protected readonly taken = computed(() => (this.forWork() ? (this.site()?.work ?? []) : this.place() === null ? (this.block()?.pictures ?? []) : [this.site()?.pictures[this.place() ?? ''] ?? '']));
  protected choose(place: string | null): void {
    this.forWork.set(false);
    this.place.set(place);
    this.picker().open();
  }
  protected take(id: string): void {
    if (this.forWork()) { const work = this.site()?.work ?? []; return this.change({ work: work.includes(id) ? work.filter((w) => w !== id) : [...work, id].slice(0, SITE_WORK_MAX) }); }
    const place = this.place(), now = this.block()?.pictures ?? [];
    if (place !== null) this.change({ pictures: { ...this.site()?.pictures, [place]: id } });
    else if (this.many()) return this.write({ pictures: now.includes(id) ? now.filter((p) => p !== id) : [...now, id].slice(0, 12) });
    else this.write({ pictures: [id] });
    this.picker().close();
  }
  protected back(place: string): void {
    const pictures = { ...this.site()?.pictures };
    delete pictures[place];
    this.change({ pictures });
  }
  protected nameOf(p: SitePicture): string { return p.alt || this.i18n.t(p.video ? 'site.work.video' : 'site.pictures.name', { n: this.pictures().length - this.pictures().indexOf(p) }); }
  protected altOf(id: string): string { return this.pictures().find((p) => p.id === id)?.alt ?? ''; }

  // ---- The collection
  protected readonly shown = signal(24);
  protected readonly adding = signal(false);
  protected readonly trouble = signal<string[]>([]);
  private readonly blobs = new Map<string, Promise<Blob>>();
  protected readonly read = (id: string): Promise<Blob> => {
    const known = this.blobs.get(id) ?? this.source().picture(id);
    this.blobs.set(id, known);
    known.catch(() => this.blobs.delete(id));
    return known;
  };
  private why = (e: unknown) => (e instanceof ApiError ? e.message : this.i18n.t('error.unexpected'));
  /** `show`: put it among the work at once. */
  protected async upload(field: HTMLInputElement, show = false): Promise<void> {
    const files = [...(field.files ?? [])], trouble: string[] = [];
    field.value = '';
    if (!files.length) return;
    this.adding.set(true); this.trouble.set([]);
    const added: string[] = [];
    // One after another: a phone on a slow line, and the server draws each one again.
    for (const file of files) await this.bring(file).then((id) => added.push(id), (e) => trouble.push(this.i18n.t('site.pictures.failed', { name: file.name, why: this.why(e) })));
    await this.refresh().catch((e) => trouble.push(this.why(e)));
    this.adding.set(false); this.trouble.set(trouble);
    const work = [...(this.site()?.work ?? []), ...added];
    if (show && added.length) this.change({ work: work.slice(0, SITE_WORK_MAX) });
    if (added.length) this.toasts.success(this.i18n.t(show ? 'site.work.added' : 'site.pictures.added', { n: added.length }));
  }
  private async bring(file: File): Promise<string> {
    if (!file.type.startsWith('video/')) return (await this.source().upload(file)).id;
    if (file.size > SITE_VIDEO_MB * 1_048_576) throw new ApiError(400, 'file_size', this.i18n.t('site.work.tooLarge', { n: SITE_VIDEO_MB }));
    const { id } = await this.source().uploadVideo(file), still = await stillOf(file);
    if (still) await this.source().poster(id, still).catch(() => undefined); // the video is there; it only starts without a picture
    return id;
  }
  private async refresh(): Promise<void> { this.pictures.set(await this.source().pictures()); }
  protected async describe(p: SitePicture, alt: string): Promise<void> {
    if (alt.trim() === p.alt) return;
    await this.tell(() => this.source().describe(p.id, alt.trim()));
  }
  protected async remove(p: SitePicture): Promise<void> { await this.tell(() => this.source().remove(p.id)); }
  private async tell(work: () => Promise<unknown>): Promise<void> {
    this.trouble.set([]);
    try {
      await work();
      await this.refresh();
    } catch (e) {
      this.trouble.set([this.why(e)]);
    }
  }
  /** Shown by the page as it is now, saved or not: then it cannot be deleted. */
  protected used(p: SitePicture): boolean { return p.used || JSON.stringify([this.site()?.pictures, this.site()?.blocks, this.site()?.work]).includes(p.id); }

  // ---- Save
  protected async save(): Promise<void> {
    const s = this.site();
    if (!s) return;
    const trim = (b: SiteBlock) => ({ ...b, items: b.items.filter((i) => i.title.trim()) });
    const done = await this.state.submit(async () => { await this.source().save({ ...s, team: s.sections.find((x) => x.id === 'team')?.on ?? true, blocks: s.blocks.map(trim) }); return true; });
    if (!done) return;
    this.dirty.set(false);
    this.toasts.success(this.i18n.t('site.saved'));
    this.page.reload();
  }
}
