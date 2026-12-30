import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { API_BASE, type ServiceNotice } from '@rivecore/contracts';
import { firstValueFrom } from 'rxjs';
import { ConnectionService } from './connection.service';
import type { RealmAuth } from './realm-auth';

const EVERY = 20_000;

/**
 * Asks every 20 seconds whether this session is still the one that counts. When the same person signs in
 * somewhere else, the answer is a 401 and the interceptor opens the sign-in page with the reason (docs 2.6).
 * The same answer says when maintenance is planned.
 */
@Injectable({ providedIn: 'root' })
export class SessionWatch {
  readonly notice = signal<ServiceNotice | null>(null);
  private readonly http = inject(HttpClient);
  private readonly connection = inject(ConnectionService);
  private area?: 'staff' | 'platform';

  start(auth: RealmAuth): void {
    if (this.area) return;
    this.area = auth.realm as 'staff' | 'platform';
    const ask = () => void this.ask(auth);
    setInterval(ask, EVERY);
    // Back at a tab that slept: at once.
    document.addEventListener('visibilitychange', () => document.hidden || ask());
    ask();
  }
  private async ask(auth: RealmAuth): Promise<void> {
    if (document.hidden || !auth.session() || !this.connection.online()) return;
    await firstValueFrom(this.http.get<ServiceNotice | null>(`${API_BASE}/${this.area}/session`)).then((n) => this.notice.set(n), () => undefined);
  }
}
