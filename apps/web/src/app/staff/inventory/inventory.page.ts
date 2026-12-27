import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslatePipe } from '@rivecore/web-core';
import { Tab } from '@rivecore/ui';
import { ClinicStore } from '../clinic.store';

/** Links between the stock pages; each page brings its own heading. */
@Component({
  selector: 'rc-inventory-page',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, Tab, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.stocks()) {
      <nav class="rc-tabs" [attr.aria-label]="'staff.nav.stock' | t">
        @for (p of pages(); track p.link) {<a [routerLink]="p.link" rcTab routerLinkActive="active" ariaCurrentWhenActive="page">{{ p.label | t }}</a>}
      </nav>
    }
    <router-outlet />
  `,
  styles: `@media print { nav { display: none; } }`,
})
export default class InventoryPage {
  protected readonly store = inject(ClinicStore);
  protected readonly pages = computed(() => [
    { label: 'staff.stock.title', link: '/inventory/stock' }, { label: 'staff.order.title', link: '/inventory/orders' }, { label: 'staff.stockDoc.title', link: '/inventory/documents' },
    { label: 'staff.supplier.title', link: '/inventory/suppliers' }, { label: 'staff.items.title', link: '/inventory/items' },
  ]);
}
