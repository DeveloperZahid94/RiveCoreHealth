import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { PortalAppointment } from '@rivecore/contracts';
import { Icon } from '@rivecore/ui';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { mapLink, saveFile } from './portal-text';
import { PortalStore } from './portal.store';

const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, '');
const escaped = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, ', ');

/** What to do with an appointment: into the calendar, the way there. A calendar is often shared, so it names no service (P-10). */
@Component({
  selector: 'rc-visit-tools',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="rc-btn" (click)="calendar()"><rc-icon name="calendar" />{{ 'portal.toCalendar' | t }}</button>
    @if (visit().address; as a) {<a class="rc-btn" [href]="map(a)" target="_blank" rel="noopener noreferrer"><rc-icon name="pin" />{{ 'portal.directions' | t }}</a>}
    @if (phone(); as p) {<a class="rc-btn" [href]="'tel:' + p"><rc-icon name="phone" />{{ 'portal.call' | t: { phone: p } }}</a>}
  `,
  styles: `:host { display: flex; flex-wrap: wrap; gap: var(--rc-space-2); } .rc-btn { color: var(--rc-text); }`,
})
export class VisitTools {
  readonly visit = input.required<PortalAppointment>();
  private readonly store = inject(PortalStore);
  private readonly i18n = inject(I18n);
  protected readonly phone = computed(() => this.visit().phone ?? this.store.clinic()?.phone);
  protected readonly map = mapLink;
  protected calendar(): void {
    const v = this.visit(), clinic = this.store.clinic()?.name ?? '';
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RiveCoreHealth//Portal//EN', 'BEGIN:VEVENT', `UID:${v.id}@rivecorehealth`, `SEQUENCE:${v.version}`, `DTSTAMP:${stamp(new Date().toISOString())}`, `DTSTART:${stamp(v.startsAt)}`, `DTEND:${stamp(v.endsAt)}`,
      `SUMMARY:${escaped(this.i18n.t('portal.calendarTitle', { clinic }))}`, ...(v.address ? [`LOCATION:${escaped(v.address)}`] : []), 'END:VEVENT', 'END:VCALENDAR', ''];
    saveFile(new Blob([lines.join('\r\n')], { type: 'text/calendar' }), 'appointment.ics');
  }
}
