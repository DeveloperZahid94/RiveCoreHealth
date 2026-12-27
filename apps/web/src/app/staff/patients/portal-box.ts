import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { PortalDeskApi } from '../portal-api';
import { RELATION_LABEL } from '../portal-text';

/** Who can see this patient in the portal, and which emails they want. */
@Component({
  selector: 'rc-portal-box',
  imports: [DatePipe, Icon, LoadState, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-card rc-stack', role: 'region', 'aria-labelledby': 'o-portal' },
  template: `
    <h2 id="o-portal">{{ 'staff.portalBox.title' | t }}</h2>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      @for (l of d.links; track l.id) {
        <p><strong>{{ l.holder ?? l.email }}</strong>, {{ relation[l.relation] | t }}<br /><span class="rc-muted">{{ l.email }}, {{ l.addedAt | date: 'd MMM y' }}</span><br />
          @if (l.closed) {<span class="rc-badge">{{ 'staff.portalBox.closed' | t }}</span>}
          @else if (l.verified) {<span class="rc-badge rc-badge-success"><rc-icon name="check" />{{ 'staff.portalBox.verified' | t }}</span>}
          @else {<span class="rc-badge rc-badge-warning"><rc-icon name="clock" />{{ 'staff.portalBox.unverified' | t }}</span>&ngsp;<a routerLink="/appointments/online">{{ 'staff.portalBox.check' | t }}</a>}</p>
      } @empty {<p class="rc-muted">{{ 'staff.portalBox.none' | t }}</p>}
      <p>{{ (d.wantsReminders ? 'staff.portalBox.reminders' : 'staff.portalBox.noReminders') | t }}<br />{{ (d.wantsRecalls ? 'staff.portalBox.recalls' : 'staff.portalBox.noRecalls') | t }}</p>
    }
  `,
  styles: `h2 { font-size: var(--rc-text-lg); } p { overflow-wrap: anywhere; }`,
})
export class PortalBox {
  readonly patientId = input.required<string>();
  private readonly api = inject(PortalDeskApi);
  protected readonly relation = RELATION_LABEL;
  protected readonly data = resource({ params: () => this.patientId(), loader: ({ params }) => this.api.ofPatient(params) });
}
