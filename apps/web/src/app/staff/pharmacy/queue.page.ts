import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EmptyState, Icon, LoadState, Pager } from '@rivecore/ui';
import { listPages, TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { BranchPicker } from '../branch-picker';
import { BranchStore } from '../branch.store';
import { onLiveChange } from '../live';
import { StockApi } from '../stock-api';

/** Prescriptions that wait to be handed out. New ones appear by themselves (PH-1). */
@Component({
  selector: 'rc-pharmacy-queue-page',
  imports: [BranchPicker, DayPipe, EmptyState, Icon, LoadState, Pager, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'staff.pharmacy.queue' | t }}</h1><rc-branch-picker /></div>
    @if (branch.id()) {<rc-load-state [of]="data" />}
    @if (data.hasValue()) {
      @if (data.value().length) {
        <ul class="rc-card" aria-live="polite">
          @for (p of pages.rows(); track p.id) {
            <li><span class="who"><strong>{{ p.patient.fullName }}</strong>&ngsp;<span class="rc-muted">{{ p.patient.mrn }}</span><br /><span class="rc-muted">{{ p.number }}, {{ p.practitioner }}, {{ p.day | day }}, {{ p.time }}</span></span>
              <span>{{ (p.medicines === 1 ? 'staff.pharmacy.medicine' : 'staff.pharmacy.medicines') | t: { n: p.medicines } }}@if (p.partly) {&ngsp;<span class="rc-badge rc-badge-warning">{{ 'staff.rxStatus.partlyDispensed' | t }}</span>}</span>
              <a class="rc-btn rc-btn-primary" [routerLink]="['/pharmacy/dispense', p.id]" [attr.aria-label]="('staff.pharmacy.open' | t) + ': ' + p.patient.fullName + ', ' + p.number"><rc-icon name="pill" />{{ 'staff.pharmacy.open' | t }}</a></li>
          }
        </ul><rc-pager [of]="pages" />
      } @else {<rc-empty-state icon="check" [heading]="'staff.pharmacy.nothing' | t" [text]="'staff.pharmacy.nothingText' | t" />}
    }
  `,
  styles: `
    .rc-page-head { margin: 0; } ul { margin: 0; padding-block: var(--rc-space-2); list-style: none; }
    li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-2) var(--rc-space-4); padding-block: var(--rc-space-3); } li + li { border-block-start: 1px solid var(--rc-border); }
    .who { flex: 1 1 16rem; min-inline-size: 0; overflow-wrap: anywhere; }
  `,
})
export default class PharmacyQueuePage {
  private readonly api = inject(StockApi);
  protected readonly branch = inject(BranchStore);
  protected readonly data = resource({ params: () => this.branch.id(), loader: ({ params }) => this.api.queue(params) });
  protected readonly pages = listPages(() => (this.data.hasValue() ? this.data.value() : []));
  constructor() {
    onLiveChange(this.branch.id, ['prescription.issued', 'prescription.cancelled', 'prescription.dispensed'], () => this.data.reload());
  }
}
