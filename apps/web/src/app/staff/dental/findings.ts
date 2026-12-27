import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import type { DentalChart } from '@rivecore/contracts';
import { Alert } from '@rivecore/ui';
import { I18n, ToastService, TranslatePipe } from '@rivecore/web-core';
import { BranchStore } from '../branch.store';
import { DentalApi } from '../dental-api';
import type { ToothChoice } from './tooth-choice';

/** Marks the chosen teeth: one tap per finding. */
@Component({
  selector: 'rc-findings',
  imports: [Alert, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @if (problem()) {<rc-alert>{{ problem() }}</rc-alert>}
    @for (g of groups(); track g.label) {
      <div role="group" [attr.aria-label]="g.label | t"><p class="label" aria-hidden="true">{{ g.label | t }}</p>
        <div class="rc-row">@for (c of g.conditions; track c.code) {<button type="button" class="rc-btn" [disabled]="busy() || (c.slot === 'surface' && !choice().surfaces().length)" (click)="record(c.code, note)">{{ c.name }}</button>}</div></div>
    }
    @if (!choice().surfaces().length) {<p class="rc-muted">{{ 'staff.dental.needSurface' | t }}</p>}
    <input #note class="rc-input" maxlength="300" autocomplete="off" [placeholder]="'staff.dental.note' | t" [attr.aria-label]="'staff.dental.note' | t" />
  `,
  styles: `.label { margin-block-end: var(--rc-space-1); font-weight: 600; } .rc-row { gap: var(--rc-space-2); }`,
})
export class Findings {
  readonly chart = input.required<DentalChart>();
  readonly patientId = input.required<string>();
  readonly visit = input<{ id: string; branchId: string }>();
  readonly choice = input.required<ToothChoice>();
  readonly recorded = output();
  private readonly api = inject(DentalApi);
  private readonly branch = inject(BranchStore);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(I18n);
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly groups = computed(() => [
    { label: 'staff.dental.found', conditions: this.chart().conditions.filter((c) => !c.treatment) }, { label: 'staff.dental.already', conditions: this.chart().conditions.filter((c) => c.treatment) },
  ]);

  protected async record(code: string, note: HTMLInputElement): Promise<void> {
    const visit = this.visit(), branchId = visit?.branchId ?? this.branch.id(), c = this.chart().conditions.find((x) => x.code === code);
    const { teeth, surfaces } = this.choice();
    if (!branchId || !c || !teeth().length || this.busy()) return;
    this.busy.set(true);
    this.problem.set('');
    try {
      await this.api.record(this.patientId(), { branchId, encounterId: visit?.id ?? null, teeth: [...teeth()], surfaces: c.slot === 'surface' ? [...surfaces()] : [], code, note: note.value.trim() || null });
      note.value = '';
      this.toasts.success(this.i18n.t('staff.dental.recorded', { name: c.name }));
      this.recorded.emit();
    } catch (e) {
      this.problem.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
}
