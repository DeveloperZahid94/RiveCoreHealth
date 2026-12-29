import { ChangeDetectionStrategy, Component, computed, inject, resource, signal, viewChild } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { CHART_TREATMENTS, type ChartTreatment, type Service } from '@rivecore/contracts';
import { formatMoney } from '@rivecore/domain';
import { Alert, Dialog, Field, Icon, InputDirective, LoadState, Pager, TableCards } from '@rivecore/ui';
import { FormState, listPages, PAGE_SIZE, protectUnsaved, TranslatePipe } from '@rivecore/web-core';
import { ClinicApi } from '../clinic-api';
import { ClinicStore } from '../clinic.store';
import { PackNewsView } from './pack-news';
import { AMOUNT, injectNotices, orNull } from './shared';

const CHART_LABEL: Record<ChartTreatment, string> = {
  filling: 'staff.chart.filling', sealant: 'staff.chart.sealant', root_canal: 'staff.chart.rootCanal', crown: 'staff.chart.crown', veneer: 'staff.chart.veneer', extracted: 'staff.chart.extracted', bridge: 'staff.chart.bridge', implant: 'staff.chart.implant',
};

/** What the clinic offers. The first list comes from the kind of clinic; prices are entered in one go. */
@Component({
  selector: 'rc-services-page',
  imports: [Alert, Dialog, Field, Icon, InputDirective, LoadState, PackNewsView, Pager, ReactiveFormsModule, TableCards, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './services.page.html',
  styles: `.group th { background: var(--rc-surface); color: var(--rc-text-muted); } .price { inline-size: 8rem; text-align: end; }`,
})
export default class ServicesPage {
  protected readonly store = inject(ClinicStore);
  private readonly api = inject(ClinicApi);
  private readonly notices = injectNotices();
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly services = resource({ loader: () => this.api.services() });
  protected readonly settings = resource({ loader: () => this.api.settings() });
  protected readonly taxes = computed(() => (this.settings.hasValue() ? this.settings.value().taxes : []));
  private readonly byGroup = computed(() => { const all = this.services.hasValue() ? this.services.value() : []; return [...new Set(all.map((s) => s.category))].flatMap((name) => all.filter((s) => s.category === name)); });
  protected readonly pages = listPages(this.byGroup);
  protected readonly categories = computed(() => [...new Set(this.byGroup().map((s) => s.category))]);
  protected readonly groups = computed(() => { const page = this.pages.rows(); return [...new Set(page.map((s) => s.category))].map((name) => ({ name, services: page.filter((s) => s.category === name) })); });
  protected money = (amount: string) => formatMoney(amount, this.store.clinic()?.currency ?? 'USD', this.store.clinic()?.locale);
  protected taxName = (id: string | null) => this.taxes().find((t) => t.id === id)?.name ?? '';

  // ---- One service
  private readonly dialog = viewChild.required(Dialog);
  protected readonly editing = signal<Service | null>(null);
  protected readonly form = this.fb.group({
    name: ['', [Validators.required, Validators.minLength(2)]], category: ['', Validators.required], durationMin: [30, [Validators.required, Validators.min(5), Validators.max(480)]], bufferMin: [0, [Validators.required, Validators.min(0), Validators.max(120)]],
    price: ['', Validators.pattern(AMOUNT)], taxRateId: [''], chartCode: ['' as ChartTreatment | ''], portalBookable: [false],
  });
  protected readonly state = new FormState(this.form);
  protected readonly chartCodes = CHART_TREATMENTS;
  protected readonly chartLabel = CHART_LABEL;

  protected edit(s: Service | null): void {
    this.editing.set(s);
    this.form.reset(s ? { ...s, price: s.price ?? '', taxRateId: s.taxRateId ?? '', chartCode: s.chartCode ?? '' } : undefined);
    this.state.reset();
    this.dialog().open();
  }
  protected async save(archived = false): Promise<void> {
    const s = this.editing();
    const { price, taxRateId, chartCode, ...rest } = this.form.getRawValue();
    const data = { ...rest, price: orNull(price), taxRateId: orNull(taxRateId), chartCode: chartCode || null };
    if (!(await this.state.submit(() => this.api.saveService(s?.id ?? null, s ? { ...data, version: s.version, archived } : data)))) return;
    this.dialog().close();
    this.notices.saved();
    this.services.reload();
  }

  // ---- All prices at once
  /** What was typed, by service; null when prices are not being entered. */
  protected readonly prices = signal<Record<string, string> | null>(null);
  protected readonly busy = signal(false);
  protected readonly tried = signal(false);
  protected wrong = (id: string) => !!this.prices()?.[id] && !AMOUNT.test(this.prices()?.[id] ?? '');
  protected readonly anyWrong = computed(() => Object.keys(this.prices() ?? {}).some((id) => this.wrong(id)));

  constructor() {
    protectUnsaved(() => !!this.prices() && !!this.changed().length);
  }
  protected startPrices(): void {
    this.tried.set(false);
    this.prices.set(Object.fromEntries((this.services.value() ?? []).map((s) => [s.id, s.price ?? ''])));
  }
  protected type(id: string, text: string): void {
    this.prices.update((all) => ({ ...all, [id]: text.trim() }));
  }
  private changed = () => (this.services.value() ?? []).filter((s) => (this.prices()?.[s.id] ?? '') !== (s.price ?? ''));
  protected async savePrices(): Promise<void> {
    this.tried.set(true);
    if (this.anyWrong()) return this.pages.go(Math.floor(this.byGroup().findIndex((s) => this.wrong(s.id)) / PAGE_SIZE));
    this.busy.set(true);
    try {
      for (const { id, practitioners, ...s } of this.changed()) {
        void practitioners;
        await this.api.saveService(id, { ...s, price: orNull(this.prices()?.[id] ?? ''), archived: false });
      }
      this.prices.set(null);
      this.notices.saved();
    } catch (e) {
      this.notices.failed(e); // what was typed stays; the prices saved so far are kept
    } finally {
      this.busy.set(false);
      this.services.reload();
    }
  }
}
