import pg from 'pg';

interface RequestMeta {
  requestId: string;
  ip?: string;
}
/** All ids below come from a VERIFIED token, never from request input (rule T-1). */
export interface TenantContext extends RequestMeta {
  tenantId: string;
  userId: string;
}
export interface PortalContext extends RequestMeta {
  tenantId: string;
  patientAccountId: string;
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

  constructor(connectionString: string, onIdleError: (err: Error) => void = () => undefined, max = 20) {
    this.pool = new pg.Pool({
      connectionString,
      max,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: 'rivecore-api',
    });
    // The pool replaces dropped idle connections; without a handler the event would stop the process.
    this.pool.on('error', onIdleError);
  }

  tenant<T>(ctx: TenantContext, work: (call: Call<'app'>) => Promise<T>): Promise<T> {
    return this.transaction('app', ctx, { 'app.tenant_id': ctx.tenantId, 'app.user_id': ctx.userId }, work);
  }

  portal<T>(ctx: PortalContext, work: (call: Call<'portal'>) => Promise<T>): Promise<T> {
    return this.transaction('portal', ctx, { 'app.tenant_id': ctx.tenantId, 'app.patient_account_id': ctx.patientAccountId }, work);
  }

  platform<T>(ctx: PlatformContext, work: (call: Call<'plat'>) => Promise<T>): Promise<T> {
    return this.transaction('plat', ctx, { 'app.platform_admin_id': ctx.adminId }, work);
  }

  /** Before sign-in: no identity at all. */
  system<T>(meta: RequestMeta, work: (call: Call<'sys'>) => Promise<T>): Promise<T> {
    return this.transaction('sys', meta, {}, work);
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
  ): Promise<T> {
    const settings = Object.entries({ ...identity, 'app.request_id': meta.requestId, 'app.ip': meta.ip ?? '' });
    const client = await this.pool.connect();
    // If ROLLBACK itself fails, the connection may still be inside a transaction: destroy it.
    let broken: Error | undefined;
    try {
      await client.query('BEGIN');
      const list = settings.map((_, i) => `set_config($${i * 2 + 1}, $${i * 2 + 2}, true)`).join(', ');
      await client.query(`SELECT ${list}`, settings.flat());
      const call: Call<S> = async <R>(fn: string, ...args: unknown[]) => {
        const [prefix, name] = fn.split('.');
        if (prefix !== schema || !/^[a-z][a-z_]*$/.test(name)) throw new Error(`Invalid function name ${fn}`);
        const { rows } = await client.query(`SELECT ${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) AS r`, args);
        return rows[0].r as R;
      };
      const result = await work(call);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch((e: Error) => (broken = e));
      throw err;
    } finally {
      client.release(broken);
    }
  }
}
