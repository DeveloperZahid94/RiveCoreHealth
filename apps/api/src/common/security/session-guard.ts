import type { Database } from '../../infrastructure/database/db';
import type { Realm } from './tokens';

/** How long an "open" answer is trusted. Database functions check the clinic and the person live anyway. */
const TRUST_MS = 10_000;

/** Is the session behind an access token still open? Sign-out and suspension then act at once, not when the token runs out. */
export class SessionGuard {
  private readonly open = new Map<string, number>();
  constructor(private readonly db: Database) {}

  async isOpen(realm: Realm, sessionId: string): Promise<boolean> {
    const key = `${realm}:${sessionId}`;
    if ((this.open.get(key) ?? 0) > Date.now()) return true;
    const open = await this.db.system({ requestId: 'session-check' }, (call) => call<boolean>('sys.auth_session_active', realm, sessionId));
    if (this.open.size > 10_000) this.open.clear();
    if (open) this.open.set(key, Date.now() + TRUST_MS);
    else this.open.delete(key);
    return open;
  }
  /** Call after anything that ends sessions, so this server asks again. */
  recheck(): void {
    this.open.clear();
  }
}
