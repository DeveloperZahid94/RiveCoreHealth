/**
 * Removes what the API and browser tests leave behind: clinics whose web address starts with
 * "test-" and platform admins at @team.rivecore.test. Nothing else is touched. Only ever on a
 * local database: it switches the append-only rule of the audit logs off inside its transaction.
 */
import pg from 'pg';

export const TEST_SLUG = 'test-';
export const TEST_TEAM = '@team.rivecore.test';

export async function removeTestData(connectionString) {
  if (!['localhost', '127.0.0.1'].includes(new URL(connectionString).hostname)) throw new Error('Test data is only removed from a local database');
  const db = new pg.Client({ connectionString });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query('ALTER TABLE core.audit_log DISABLE TRIGGER audit_log_append_only; ALTER TABLE core.platform_audit DISABLE TRIGGER platform_audit_append_only');
    const ids = async (sql, like) => (await db.query(sql, [like])).rows.map((r) => r.id);
    const tenants = await ids('SELECT id FROM core.tenants WHERE starts_with(slug, $1)', TEST_SLUG);
    const admins = await ids(`SELECT id FROM core.platform_admins WHERE email LIKE '%' || $1`, TEST_TEAM);
    await db.query('DELETE FROM core.platform_audit WHERE about_tenant = ANY ($1) OR admin_id = ANY ($2) OR entity_id = ANY ($2)', [tenants, admins]);
    await db.query('DELETE FROM auth.accounts WHERE admin_id = ANY ($2) OR user_id IN (SELECT id FROM core.users WHERE tenant_id = ANY ($1))', [tenants, admins]);
    await db.query('DELETE FROM core.platform_admins WHERE id = ANY ($1)', [admins]);
    for (const table of ['outbox', 'audit_log', 'user_roles', 'user_branches', 'users', 'branches', 'tenant_features', 'tenant_categories']) {
      await db.query(`DELETE FROM core.${table} WHERE tenant_id = ANY ($1)`, [tenants]);
    }
    await db.query('DELETE FROM core.tenants WHERE id = ANY ($1)', [tenants]);
    await db.query('ALTER TABLE core.audit_log ENABLE TRIGGER audit_log_append_only; ALTER TABLE core.platform_audit ENABLE TRIGGER platform_audit_append_only');
    await db.query('COMMIT');
  } finally {
    await db.end(); // closing without COMMIT rolls back
  }
}
