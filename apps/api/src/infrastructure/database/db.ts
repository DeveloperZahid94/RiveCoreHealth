import pg from 'pg';
import { Slots } from '../../common/slots';

interface RequestMeta {
  requestId: string;
  ip?: string;
  /** Called when the work is saved. */
  answered?: () => void;
}
/** All ids below come from a VERIFIED token, never from request input (rule T-1). */
export interface TenantContext extends RequestMeta {
  tenantId: string;
  userId: string;
}
export interface PortalContext extends RequestMeta {
  tenantId: string;
  patientAccountId: string;
  codeAt: string;
}
export interface PlatformContext extends RequestMeta {
  adminId: string;
}

type Schema = 'app' | 'portal' | 'plat' | 'sys';
/** Calls one stored function that returns a single value. The name is a constant in our code. */
export type Call<S extends Schema> = <T = unknown>(fn: `${S}.${string}`, ...args: unknown[]) => Promise<T>;

/**
 * The API connects as rivecore_app, which can ONLY execute functions. There is no way to
 * run other SQL from a handler: each entry point hands out a `call` for its own schema.
 * Context is transaction-local, so nothing leaks between pooled connections (rule T-5).
 */
export class Database {
  private readonly pool: pg.Pool;
  private readonly perTenant: Slots;

  constructor(connectionString: string, onIdleError: (err: Error) => void = () => undefined, max = 20) {
    this.pool = new pg.Pool({
      connectionString,
      max,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: 'rivecore-api',
    });
    this.perTenant = new Slots(Math.max(1, Math.floor(max * 0.6))); // the rest stays free for the other clinics and for signing in
    // The pool replaces dropped idle connections; without a handler the event would stop the process.
    this.pool.on('error', onIdleError);
  }

  /** `seconds`: for the few actions that may take longer than an ordinary request. */
  tenant<T>(ctx: TenantContext, work: (call: Call<'app'>) => Promise<T>, seconds?: number): Promise<T> {
    return this.perTenant.run(ctx.tenantId, () =>
      this.transaction('app', ctx, { 'app.tenant_id': ctx.tenantId, 'app.user_id': ctx.userId, ...(seconds ? { statement_timeout: `${seconds}s` } : {}) }, work));
  }

  portal<T>(ctx: PortalContext, work: (call: Call<'portal'>) => Promise<T>): Promise<T> {
    return this.transaction('portal', ctx, { 'app.tenant_id': ctx.tenantId, 'app.patient_account_id': ctx.patientAccountId, 'app.code_at': ctx.codeAt }, work);
  }

  platform<T>(ctx: PlatformContext, work: (call: Call<'plat'>) => Promise<T>, seconds?: number): Promise<T> {
    return this.transaction('plat', ctx, { 'app.platform_admin_id': ctx.adminId, ...(seconds ? { statement_timeout: `${seconds}s` } : {}) }, work);
  }

  /** Before sign-in: no identity at all. */
  system<T>(meta: RequestMeta, work: (call: Call<'sys'>) => Promise<T>, seconds?: number): Promise<T> {
    return this.transaction('sys', meta, seconds ? { statement_timeout: `${seconds}s` } : {}, work);
  }

  /** Reads only, and everything as it was at one moment, however long it takes. */
  snapshot<T>(meta: RequestMeta, work: (call: Call<'sys'>) => Promise<T>): Promise<T> {
    return this.transaction('sys', meta, { statement_timeout: '60s', idle_in_transaction_session_timeout: '10min' }, work, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  close(): Promise<void> {
    return this.pool.end();
  }

  private async transaction<S extends Schema, T>(
    schema: S,
    meta: RequestMeta,
    identity: Record<string, string>,
    work: (call: Call<S>) => Promise<T>,
    begin = 'BEGIN',
  ): Promise<T> {
    const settings = Object.entries({ ...identity, 'app.request_id': meta.requestId, 'app.ip': meta.ip ?? '' });
    const client = await this.pool.connect();
    // If ROLLBACK itself fails, the connection may still be inside a transaction: destroy it.
    let broken: Error | undefined;
    try {
      await client.query(begin);
      const list = settings.map((_, i) => `set_config($${i * 2 + 1}, $${i * 2 + 2}, true)`).join(', ');
      await client.query(`SELECT ${list}`, settings.flat());
      const call: Call<S> = async <R>(fn: string, ...args: unknown[]) => {
        const [prefix, name] = fn.split('.');
        if (prefix !== schema || !/^[a-z][a-z0-9_]*$/.test(name)) throw new Error(`Invalid function name ${fn}`);
        const { rows } = await client.query(`SELECT ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) AS r`, args);
        return rows[0].r as R;
      };
      const result = await work(call);
      await client.query('COMMIT');
      meta.answered?.();
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch((e: Error) => (broken = e));
      throw err;
    } finally {
      client.release(broken);
    }
  }
}
