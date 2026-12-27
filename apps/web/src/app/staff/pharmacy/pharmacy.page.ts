import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslatePipe } from '@rivecore/web-core';
import { Tab } from '@rivecore/ui';

@Component({
  selector: 'rc-pharmacy-page',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, Tab, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="rc-tabs" [attr.aria-label]="'staff.nav.pharmacy' | t">
      @for (p of pages; track p.link) {<a [routerLink]="p.link" rcTab routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: true }">{{ p.label | t }}</a>}
    </nav>
    <router-outlet />
  `,
})
export default class PharmacyPage {
  protected readonly pages = [{ label: 'staff.pharmacy.queue', link: '/pharmacy' }, { label: 'staff.pharmacy.sale', link: '/pharmacy/sale' }, { label: 'staff.pharmacy.given', link: '/pharmacy/given' }];
}
