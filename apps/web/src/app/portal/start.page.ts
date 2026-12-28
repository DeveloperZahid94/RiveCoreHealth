import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import HomePage from './home.page';
import { PortalStore } from './portal.store';
import { SmilePage } from './site/smile.page';

/** The clinic's public page, in the design its template has (docs 5.11). A new design: a page in `site/`, its name in SITE_DESIGNS, a case here. */
@Component({
  selector: 'rc-portal-start-page',
  imports: [HomePage, SmilePage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (store.clinic()?.site?.design) {
      @case ('smile') {@defer (on immediate) {<rc-smile-page />}}
      @default {@defer (on immediate) {<rc-portal-home-page />}}
    }
  `,
})
export default class StartPage {
  protected readonly store = inject(PortalStore);
}
