import { computed, inject, Injectable, resource, signal } from '@angular/core';
import type { AttendanceNow } from '@rivecore/contracts';
import { ClinicStore } from '../clinic.store';
import { TeamApi } from '../team-api';

const KEY = 'rc-check-asked';

/** Whether the signed-in person checks in and out here, and what the button does now. */
@Injectable({ providedIn: 'root' })
export class AttendanceStore {
  private readonly api = inject(TeamApi);
  private readonly clinic = inject(ClinicStore);
  private readonly data = resource({ params: () => (this.clinic.has('attendance') && !this.clinic.guestUntil() ? this.clinic.clinic()?.user.id : undefined), loader: () => this.api.now() });
  /** null: does not take part, or not known yet. */
  readonly now = computed(() => { const v = this.data.hasValue() ? this.data.value() : null; return v?.on ? v : null; });
  private readonly asked = signal(sessionStorage.getItem(KEY));
  private readonly today = () => `${this.clinic.clinic()?.user.id}:${new Date().toDateString()}`;
  /** The first time on this day, unless "Later" was chosen in this window. */
  readonly ask = computed(() => !!this.now()?.ask && this.asked() !== this.today() && !this.clinic.readOnly());

  later(): void {
    sessionStorage.setItem(KEY, this.today());
    this.asked.set(this.today());
  }
  set = (now: AttendanceNow) => this.data.set(now);
  reload = () => this.data.reload();
}
