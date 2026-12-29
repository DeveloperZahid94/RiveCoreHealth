import { ChangeDetectionStrategy, Component, computed, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { RxView } from '@rivecore/web-paper';
import { PortalApi } from './portal-api';
import { PortalStore } from './portal.store';
import { RxDownload } from './rx-download';
import { Unlock } from './unlock';

/** A prescription in the clinic's design, with the teeth and the plan when the clinic wants them on it (PP-12). */
@Component({
  selector: 'rc-portal-prescription-page',
  imports: [Icon, RouterLink, RxView, TranslatePipe, Unlock],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rc-unlock [of]="data" />
    @if (paper(); as p) {<rc-rx-view [paper]="p" [file]="p.title"><a rxActions class="rc-btn" [routerLink]="store.base() + '/records'"><rc-icon name="back" />{{ 'portal.nav.records' | t }}</a></rc-rx-view>}
  `,
})
export default class PrescriptionPage {
  readonly id = input.required<string>();
  private readonly api = inject(PortalApi);
  private readonly download = inject(RxDownload);
  protected readonly store = inject(PortalStore);
  protected readonly data = resource({ params: () => this.id(), loader: async ({ params }) => this.download.paper(await this.api.prescription(params)) });
  protected readonly paper = computed(() => (this.data.hasValue() ? this.data.value() : undefined));
}
