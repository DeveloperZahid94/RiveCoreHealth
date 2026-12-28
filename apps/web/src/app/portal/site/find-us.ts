import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '@rivecore/ui';
import { PatientAuth, TranslatePipe } from '@rivecore/web-core';
import { DayPipe, hoursOf, mapLink, openNow } from '../portal-text';
import { PortalStore } from '../portal.store';

/** "Find us" on a clinic's website: how to reach it, each branch with its hours, and the way in for its own patients. */
@Component({
  selector: 'rc-find-us',
  imports: [DayPipe, Icon, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './find-us.html',
  styleUrl: './find-us.scss',
})
export class FindUs {
  protected readonly store = inject(PortalStore);
  protected readonly auth = inject(PatientAuth);
  protected readonly map = mapLink;
  protected readonly hours = hoursOf;
  protected readonly now = openNow;
}
