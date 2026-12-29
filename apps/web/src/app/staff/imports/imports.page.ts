import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, type ElementRef, inject, linkedSignal, resource, signal, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import type { ImportBatch, ImportResult, ImportUndo } from '@rivecore/contracts';
import { DATE_ORDERS, type DateOrder, dateOrder, IMPORT_COLUMNS, IMPORT_KINDS, type ImportKind, matchColumns, MAX_IMPORT_ROWS, parseCsv, readCell } from '@rivecore/domain';
import { Alert, Dialog, Icon, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, I18n, listPages, TranslatePipe } from '@rivecore/web-core';
import { AdministrationApi } from '../administration-api';
import { BranchStore } from '../branch.store';
import { ClinicStore } from '../clinic.store';
import { saveCsv } from '../csv-file';
import { StockApi } from '../stock-api';
import en from './en.json';
import { KIND_TEXT, problemText } from './import-problems';

interface Sheet { name: string; headings: string[]; rows: { row: number; cells: string[] }[] }
const ORDER_TEXT: Record<DateOrder, string> = { dmy: 'staff.import.dmy', mdy: 'staff.import.mdy', ymd: 'staff.import.ymd' };
const SHOWN = 100;

/** Bringing a clinic in from spreadsheets (CS-10, docs 10.6): choose, match the columns, check, bring in, and take back. */
@Component({
  selector: 'rc-imports-page',
  imports: [Alert, DatePipe, Dialog, Icon, LoadState, Pager, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  templateUrl: './imports.page.html',
  styles: `
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr)); gap: var(--rc-space-4); }
    label.pair { display: grid; gap: var(--rc-space-1); font-weight: 600; }
    .pair small { font-weight: 400; }
    ol { padding-inline-start: var(--rc-space-5); }
  `,
})
export default class ImportsPage {
  private readonly api = inject(AdministrationApi);
  private readonly stock = inject(StockApi);
  private readonly i18n = inject(I18n);
  private readonly clinic = inject(ClinicStore);
  protected readonly branches = inject(BranchStore);

  protected readonly kinds = computed(() => IMPORT_KINDS.filter((k) => (k === 'stock' || k === 'suppliers' ? this.clinic.has('inventory') : k === 'items' ? this.clinic.has('inventory') || this.clinic.has('emr') : k === 'balances' ? this.clinic.has('billing') : true)));
  protected readonly text = KIND_TEXT;
  protected readonly orders = DATE_ORDERS.map((id) => ({ id, label: ORDER_TEXT[id] }));
  protected readonly max = MAX_IMPORT_ROWS;
  protected readonly shownRows = SHOWN;
  protected readonly kind = signal<ImportKind>('patients');
  protected readonly columns = computed(() => IMPORT_COLUMNS[this.kind()]);
  protected readonly done = resource({ loader: () => this.api.imports() });
  protected readonly pages = listPages(() => (this.done.hasValue() ? this.done.value() : []));

  // ---- Where it goes
  private readonly options = resource({ params: () => this.kind() === 'stock' || undefined, loader: () => this.stock.options() });
  protected readonly places = computed(() => {
    if (this.kind() === 'stock') return this.options.hasValue() ? this.options.value().locations.map((l) => ({ id: l.id, name: l.name })) : [];
    return this.kind() === 'patients' || this.kind() === 'balances' ? this.branches.all().map((b) => ({ id: b.id, name: b.name })) : null;
  });
  protected readonly place = linkedSignal<string | null>(() => this.places()?.find((p) => p.id === this.branches.id())?.id ?? this.places()?.[0]?.id ?? null);

  // ---- The file, and which column is which
  protected readonly sheet = signal<Sheet | null>(null);
  protected readonly fileProblem = signal('');
  protected readonly match = linkedSignal<Record<string, number>>(() => matchColumns(this.kind(), this.sheet()?.headings ?? []));
  /** A column that nobody could fill in: the file cannot be checked. */
  protected readonly missing = computed(() => this.columns().filter((c) => c.required && this.match()[c.key] === undefined));
  protected readonly found = computed(() => {
    const dates = this.columns().filter((c) => c.type === 'date' && this.match()[c.key] !== undefined).map((c) => this.match()[c.key]);
    return dates.length ? dateOrder((this.sheet()?.rows ?? []).flatMap((r) => dates.map((i) => r.cells[i] ?? '')).filter(Boolean)) : 'ymd';
  });
  /** Only asked when the dates themselves do not tell. */
  protected readonly order = linkedSignal<DateOrder | null>(() => this.found());
  protected readonly cells = computed(() => {
    const match = this.match(), order = this.order() ?? 'ymd', columns = this.columns().filter((c) => match[c.key] !== undefined);
    return (this.sheet()?.rows ?? []).map((r) => ({ n: r.row, cells: Object.fromEntries(columns.map((c) => [c.key, readCell(c.type, r.cells[match[c.key]] ?? '', order)])) }));
  });
  protected readonly missingNames = computed(() => this.missing().map((c) => c.heading).join(', '));
  protected first = (key: string) => this.cells().find((r) => r.cells[key])?.cells[key] ?? '';

  // ---- What the server says. Any change above makes it old.
  private readonly basis = computed(() => ({ cells: this.cells(), place: this.place() }));
  protected readonly result = linkedSignal<unknown, ImportResult | null>({ source: this.basis, computation: () => null });
  protected readonly duplicates = linkedSignal<unknown, boolean>({ source: this.basis, computation: () => false });
  private readonly key = linkedSignal<unknown, string>({ source: this.basis, computation: () => crypto.randomUUID() });
  protected readonly likely = computed(() => this.result()?.problems.filter((p) => p.code === 'possible_duplicate').length ?? 0);
  protected readonly problems = computed(() => (this.result()?.problems ?? []).slice(0, SHOWN).map((p) => ({ ...p, column: this.columns().find((c) => c.key === p.field)?.heading, who: this.nameOf(p.row), text: problemText(p.code) })));
  protected readonly state = new FormState(inject(FormBuilder).group({}));
  protected readonly undoState = new FormState(inject(FormBuilder).group({}));
  protected readonly finished = linkedSignal<unknown, number | null>({ source: this.basis, computation: () => null });

  private readonly picker = viewChild<ElementRef<HTMLInputElement>>('picker');
  private readonly dialog = viewChild.required(Dialog);
  protected readonly undoing = signal<ImportBatch | null>(null);
  protected readonly undone = signal<ImportUndo | null>(null);

  constructor() {
    this.i18n.add(en);
  }
  private nameOf(row: number): string {
    const cells = this.cells().find((r) => r.n === row)?.cells ?? {};
    return cells['fullName'] || cells['name'] || cells['item'] || cells['number'] || '';
  }
  protected choose(kind: string): void {
    this.kind.set(kind as ImportKind);
    this.clear();
  }
  protected clear(): void {
    this.sheet.set(null);
    this.fileProblem.set('');
    this.finished.set(null);
    this.state.reset();
    const input = this.picker()?.nativeElement;
    if (input) input.value = '';
  }
  protected template(): void {
    const c = this.columns();
    saveCsv(`${this.kind()}-template`, [c.map((x) => x.heading), c.map((x) => x.example)]);
  }
  protected async read(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    this.clear();
    const bytes = new Uint8Array(await file.arrayBuffer());
    // A workbook is a ZIP or an old binary file; only its export as CSV is a plain list.
    if ((bytes[0] === 0x50 && bytes[1] === 0x4b) || bytes[0] === 0xd0) return this.fileProblem.set(this.i18n.t('staff.import.workbook'));
    if (bytes.length > 4_000_000) return this.fileProblem.set(this.i18n.t('staff.import.tooMany', { n: MAX_IMPORT_ROWS }));
    let text: string;
    if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(bytes);
    else {
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = new TextDecoder('windows-1252').decode(bytes); }
    }
    const [head, ...rows] = parseCsv(text);
    if (!rows.length) return this.fileProblem.set(this.i18n.t('staff.import.empty'));
    if (rows.length > MAX_IMPORT_ROWS) return this.fileProblem.set(this.i18n.t('staff.import.tooMany', { n: MAX_IMPORT_ROWS }));
    this.sheet.set({ name: file.name, headings: head.cells, rows });
  }
  protected pair(key: string, at: string): void {
    const next = { ...this.match() };
    if (at === '') delete next[key];
    else next[key] = Number(at);
    this.match.set(next);
  }
  protected async check(duplicates: boolean): Promise<void> {
    const r = await this.state.submit(() => this.send(null, duplicates));
    if (!r) return;
    this.duplicates.set(duplicates);
    this.result.set(r);
  }
  protected async bring(): Promise<void> {
    const r = await this.state.submit(() => this.send(this.key(), this.duplicates()));
    if (!r) return;
    this.finished.set(r.ready);
    this.result.set({ ...r, ready: 0 });
    this.done.reload();
  }
  private send = (key: string | null, duplicates: boolean) => this.api.import({ kind: this.kind(), placeId: this.place(), file: this.sheet()?.name ?? '', duplicates, key, rows: this.cells() });

  /** The rows that were left out, as they were, with the reason beside them: to correct and bring in again. */
  protected saveLeft(): void {
    const sheet = this.sheet(), problems = new Map(this.result()?.problems.map((p) => [p.row, p]));
    if (!sheet) return;
    const why = (row: number) => {
      const p = problems.get(row), column = this.columns().find((c) => c.key === p?.field)?.heading;
      return p ? [column, this.i18n.t(problemText(p.code))].filter(Boolean).join(': ') : '';
    };
    saveCsv(`${this.kind()}-to-correct`, [[...sheet.headings, this.i18n.t('staff.import.why')], ...sheet.rows.filter((r) => problems.has(r.row)).map((r) => [...sheet.headings.map((_, i) => r.cells[i] ?? ''), why(r.row)])]);
  }
  protected askUndo(b: ImportBatch): void {
    this.undoing.set(b);
    this.undone.set(null);
    this.undoState.reset();
    this.dialog().open();
  }
  protected async undo(): Promise<void> {
    const b = this.undoing(), r = b && (await this.undoState.submit(() => this.api.undoImport(b.id)));
    if (!r) return;
    this.undone.set(r);
    this.done.reload();
  }
}
