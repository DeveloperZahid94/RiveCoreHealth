import { Injectable, signal } from '@angular/core';
import { API_BASE } from '@rivecore/contracts';

/** Is the API reachable? Set by real requests; while it is not, checks until it is back (docs 10.4). */
@Injectable({ providedIn: 'root' })
export class ConnectionService {
  readonly online = signal(true);
  /** Maintenance: what the server says while it lets nobody in. */
  readonly stopped = signal('');
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    addEventListener('offline', () => this.lost());
    addEventListener('online', () => void this.check());
  }
  lost(): void {
    if (!this.online()) return;
    this.online.set(false);
    this.schedule();
  }
  restored(): void {
    clearTimeout(this.timer);
    this.online.set(true);
  }
  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.check(), 5000);
  }
  private async check(): Promise<void> {
    if (this.online()) return;
    const ok = await fetch(`${API_BASE}/health`, { cache: 'no-store' }).then((r) => r.ok, () => false);
    if (ok) this.restored();
    else this.schedule();
  }
}
