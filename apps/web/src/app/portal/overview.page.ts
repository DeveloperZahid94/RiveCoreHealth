import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PortalAppointment } from '@rivecore/contracts';
import { Icon, LoadState } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { PortalFiles } from './files';
import { PastVisits } from './past-visits';
import { PortalApi } from './portal-api';
import { DayPipe, daysUntil, dayText, MoneyPipe, visitLabel } from './portal-text';
import { PortalStore } from './portal.store';
import { Unlock } from './unlock';
import { VisitTools } from './visit-tools';

/** What a patient sees first after signing in: the next visit, the newest prescriptions and files, what waits for them, and the ways on. Only the files need a fresh code, and they ask quietly. */
@Component({
  selector: 'rc-portal-overview-page',
  imports: [DayPipe, Icon, LoadState, MoneyPipe, PastVisits, PortalFiles, RouterLink, TranslatePipe, Unlock, VisitTools],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './overview.page.html',
  styleUrl: './overview.page.scss',
})
export default class OverviewPage {
  protected readonly store = inject(PortalStore);
  private readonly api = inject(PortalApi);
  protected readonly labelOf = visitLabel;
  protected until = (v: PortalAppointment) => daysUntil(v.day, v.timezone);
  protected part = (day: string, of: 'week' | 'month') => (of === 'week' ? dayText(day, 'week') : dayText(day, 'month').split(' ')[0]);
  protected readonly photos = computed(() => new Set(this.store.clinic()?.practitioners.filter((p) => p.hasPhoto).map((p) => p.id)));
  protected readonly visits = resource({ loader: () => this.api.visits() });
  private readonly me = resource({ loader: () => this.api.me() });
  /** The holder's own first name; an account can also be for others only. */
  protected readonly name = computed(() => (this.me.hasValue() ? (this.me.value().fullName ?? '').split(' ')[0] : ''));
  private readonly all = computed(() => (this.visits.hasValue() ? this.visits.value() : []));
  private readonly coming = computed(() => this.all().filter((v) => v.upcoming).sort((a, b) => a.startsAt.localeCompare(b.startsAt)));
  protected readonly next = computed(() => this.coming()[0]);
  protected readonly more = computed(() => this.coming().length - 1);
  protected readonly past = computed(() => this.all().filter((v) => !v.upcoming && v.status !== 'cancelled').sort((a, b) => b.startsAt.localeCompare(a.startsAt)).slice(0, 3));

  /** The people whose records the clinic has opened. */
  protected readonly open = computed(() => (this.me.hasValue() ? this.me.value().people.filter((p) => p.verified && !p.closed) : []));
  private readonly people = computed(() => (this.open().length ? this.open() : undefined));
  protected readonly records = resource({
    params: () => this.people(),
    loader: async ({ params }) => {
      const each = await Promise.all(params.map(async (p) => ({ p, r: await this.api.records(p.patientId) })));
      return {
        prescriptions: each.flatMap((x) => x.r.prescriptions), documents: each.flatMap((x) => x.r.documents),
        owners: new Map(each.flatMap((x) => [...x.r.prescriptions, ...x.r.documents].map((f) => [f.id, x.p.fullName] as const))),
      };
    },
  });
  protected readonly money = resource({
    params: () => this.people(),
    loader: ({ params }) => Promise.all(params.map(async (p) => {
      const { balance, plans } = await this.api.bills(p.patientId);
      return { id: p.patientId, name: p.fullName, balance, due: /[1-9]/.test(balance) && !balance.startsWith('-'), plans: plans.some((x) => x.status === 'presented') };
    })),
  });
}
