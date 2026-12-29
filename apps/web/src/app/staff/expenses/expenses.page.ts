import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Tab } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';

/** Links between the expense pages; each page brings its own heading. */
@Component({
  selector: 'rc-expenses-page',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, Tab, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="rc-tabs" [attr.aria-label]="'staff.nav.expenses' | t">
      @for (p of pages; track p.link) {<a [routerLink]="p.link" rcTab routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: true }">{{ p.label | t }}</a>}
    </nav>
    <router-outlet />
  `,
  styles: `@media print { nav { display: none; } }`,
})
export default class ExpensesPage {
  protected readonly pages = [
    { label: 'staff.nav.expenses', link: '/expenses' }, { label: 'staff.expense.repeats', link: '/expenses/repeating' },
    { label: 'staff.expense.lists', link: '/expenses/lists' }, { label: 'staff.expense.report', link: '/expenses/report' },
  ];
}
