import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import { Router } from '@angular/router';
import { Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { RouterLink } from '@angular/router';
import { DayPipe } from '../appointment-text';
import { TeamApi } from '../team-api';
import { PayLines } from './pay-lines';
import { monthName } from './team-text';

/** One payslip, ready to print or to keep as a PDF from the print window. */
@Component({
  selector: 'rc-payslip',
  imports: [DayPipe, Icon, LoadState, PayLines, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="screen rc-row"><a class="rc-btn" [routerLink]="back"><rc-icon name="back" />{{ 'staff.back' | t }}</a><button type="button" class="rc-btn rc-btn-primary" [disabled]="!data.hasValue()" (click)="print()">{{ 'staff.frame.print' | t }}</button></div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let p = data.value();
      <article class="rc-stack"><header><strong>{{ p.legalName ?? p.clinic }}</strong><br />{{ p.branch }}@if (p.address) {<br /><span class="lines">{{ p.address }}</span>}</header>
        <h1>{{ 'staff.pay.slipOf' | t: { month: name(p.month) } }}</h1><p><strong>{{ p.name }}</strong>@if (p.paidOn) {<br />{{ 'staff.pay.paidOn' | t: { day: (p.paidOn | day) } }}}</p>
        <rc-pay-lines [pay]="p" /></article>
    }
  `,
  styles: `
    :host { display: block; } .screen { margin-block-end: var(--rc-space-4); } article { max-inline-size: 44rem; padding: var(--rc-space-8); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); }
    header { padding-block-end: var(--rc-space-3); border-block-end: 2px solid var(--rc-brand); } h1 { font-size: var(--rc-text-xl); } .lines { white-space: pre-line; }
    @media (max-width: 600px) { article { padding: var(--rc-space-4); } } @media print { .screen { display: none; } article { max-inline-size: none; padding: 0; border: 0; } }
  `,
})
export default class PayslipPage {
  readonly id = input.required<string>();
  private readonly api = inject(TeamApi);
  protected readonly back = inject(Router).url.startsWith('/team') ? '/team/salaries' : '/my';
  protected readonly name = monthName;
  protected readonly data = resource({ params: () => this.id(), loader: ({ params }) => this.api.payslip(params) });
  protected print = () => window.print();
}
