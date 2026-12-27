import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { BillHead } from '@rivecore/contracts';
import { TranslatePipe } from '@rivecore/web-core';
import { PrivateImage } from '../private-image';

/** An invoice or receipt as it is printed. The head is the one of the day it was made. */
@Component({
  selector: 'rc-bill-paper',
  imports: [PrivateImage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let h = head();
    <div class="screen rc-row"><ng-content select="[rcPaperActions]" /><button type="button" class="rc-btn rc-btn-primary" (click)="print()">{{ 'staff.bill.print' | t }}</button></div>
    <article class="rc-stack" [class.narrow]="narrow()">
      <header>@if (h.hasLogo && !narrow()) {<rc-private-image class="logo" path="logo" empty="building" />}
        <div><strong>{{ h.legalName ?? h.clinic }}</strong><br />{{ h.branch }}@if (h.address) {<br /><span class="lines">{{ h.address }}</span>}@if (h.phone) {<br />{{ h.phone }}}@if (h.taxNumber) {<br />{{ 'staff.bill.taxNumber' | t: { n: h.taxNumber } }}}</div></header>
      <h1>{{ heading() }}</h1>
      @if (h.patient) {<p><strong>{{ h.patient }}</strong><br />{{ h.mrn }}@if (h.patientAddress && !narrow()) {<br /><span class="lines">{{ h.patientAddress }}</span>}</p>}
      <ng-content />
    </article>
  `,
  styles: `
    :host { display: block; } .screen { margin-block-end: var(--rc-space-4); }
    article { max-inline-size: 52rem; padding: var(--rc-space-8); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); }
    .narrow { max-inline-size: 80mm; padding: var(--rc-space-3); font-size: var(--rc-text-sm); }
    header { display: flex; align-items: center; gap: var(--rc-space-4); padding-block-end: var(--rc-space-3); border-block-end: 2px solid var(--rc-brand); } h1 { font-size: var(--rc-text-xl); }
    .lines { white-space: pre-line; } @media (max-width: 600px) { article { padding: var(--rc-space-4); } }
    @media print { .screen { display: none; } article { max-inline-size: none; padding: 0; border: 0; } .narrow { max-inline-size: 72mm; } }
  `,
})
export class BillPaper {
  readonly heading = input.required<string>();
  readonly head = input.required<BillHead>();
  /** For an 80 mm receipt printer. */
  readonly narrow = input(false);
  protected print = () => window.print();
}
