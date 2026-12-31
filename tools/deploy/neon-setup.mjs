#!/usr/bin/env node
/**
 * One-time preparation of an empty Neon database (docs 11.10). Run on your own computer:
 *   node tools/deploy/neon-setup.mjs
 *
 * Takes the connection string of the project's owner from var/deploy/neon-url.txt, or asks for it. Creates the roles
 * of db/bootstrap/00_roles.sql with new passwords, and the production keys. It prints no secret: everything goes to
 * var/deploy/, which Git ignores. The tables come from the migrations, not from here.
 * It refuses to run twice: new keys would sign everybody out and make stored secrets unreadable.
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import pg from 'pg';

const dir = process.env.DEPLOY_DIR ?? join(resolve(import.meta.dirname, '..', '..'), 'var', 'deploy');
const envFile = join(dir, 'production.env'), pasteFile = join(dir, 'paste-into-render-and-github.txt'), urlFile = join(dir, 'neon-url.txt');
const appAddress = process.env.APP_URL ?? 'https://rivecorehealth.onrender.com';
const fail = (message) => { console.error(`\n${message}`); process.exit(1); };
if (existsSync(envFile)) fail(`Already set up: ${envFile} exists.`);

let input = existsSync(urlFile) ? readFileSync(urlFile, 'utf8') : '';
if (!input.trim()) {
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  input = await ask.question('Neon connection string (Connection pooling off): ');
  ask.close();
}
let admin;
try {
  admin = new URL(input.trim().replace(/^psql\s+/, '').replace(/^['"]|['"]$/g, ''));
  if (!/^postgres(ql)?:$/.test(admin.protocol) || admin.pathname.length < 2) throw new Error();
} catch { fail('That is not a postgresql:// connection string with a database name.'); }
const DB = decodeURIComponent(admin.pathname.slice(1));
// Migrations take a lock for the whole session, which the pooled address does not keep.
admin.hostname = admin.hostname.replace('-pooler.', '.');
// The certificate of the server is always checked. Only a rehearsal on this computer has none.
if (admin.hostname !== 'localhost') admin.searchParams.set('sslmode', 'verify-full');
admin.searchParams.delete('channel_binding');

const signIn = async (url, tries = 1) => {
  const c = new pg.Client({ connectionString: url.href, application_name: 'rivecore-setup', connectionTimeoutMillis: 20_000 });
  try { await c.connect(); return c; } catch (err) {
    await c.end().catch(() => undefined);
    // Neon needs a moment before it knows a new role.
    if (err.code !== '28P01' || url === admin || tries >= 12) throw err;
    await new Promise((done) => setTimeout(done, 5000));
    return signIn(url, tries + 1);
  }
};
const run = async (url, work) => {
  const c = await signIn(url);
  try { return await work(c); } finally { await c.end(); }
};
const password = () => randomBytes(30).toString('base64url');
const owner = password(), app = password();

try {
  await run(admin, async (c) => {
    const { rows: [now] } = await c.query(`SELECT current_setting('server_version_num')::int AS version,
      (SELECT count(*)::int FROM pg_roles WHERE rolname LIKE 'rivecore\\_%') AS roles,
      (SELECT count(*)::int FROM pg_class k JOIN pg_namespace n ON n.oid = k.relnamespace WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema') AS objects`);
    if (now.version < 180000) throw new Error(`This is PostgreSQL ${Math.floor(now.version / 10000)}. RiveCoreHealth needs 18: make a new Neon project with version 18.`);
    if (now.objects) throw new Error('This database is not empty. Use a new, empty one.');
    if (now.roles) {
      // An earlier run stopped after making the roles. Nothing uses them yet: they only get new passwords.
      await c.query(`ALTER ROLE rivecore_owner PASSWORD ${c.escapeLiteral(owner)}`);
      await c.query(`ALTER ROLE rivecore_app PASSWORD ${c.escapeLiteral(app)}`);
      return;
    }
    const db = c.escapeIdentifier(DB);
    // All or nothing: a run that stops halfway can be started again.
    await c.query('BEGIN');
    const plain = 'NOCREATEDB NOCREATEROLE';
    await c.query(`CREATE ROLE rivecore_owner LOGIN ${plain} PASSWORD ${c.escapeLiteral(owner)}`);
    await c.query(`CREATE ROLE rivecore_exec NOLOGIN ${plain}`);
    await c.query(`CREATE ROLE rivecore_app LOGIN ${plain} PASSWORD ${c.escapeLiteral(app)}`);
    await c.query(`CREATE ROLE rivecore_sql NOLOGIN ${plain}`);
    await c.query('GRANT rivecore_exec, rivecore_sql TO rivecore_owner');
    await c.query('GRANT rivecore_app TO rivecore_owner WITH INHERIT FALSE, SET TRUE');
    // How busy the database is, for the console. Neon gives its owner the right to pass on pg_monitor, which holds it.
    await c.query('SAVEPOINT stats');
    try { await c.query('GRANT pg_read_all_stats TO rivecore_owner'); } catch {
      await c.query('ROLLBACK TO stats');
      try { await c.query('GRANT pg_monitor TO rivecore_owner'); } catch {
        await c.query('ROLLBACK TO stats');
        console.log('Note: the console will not show how busy the database is (this account may not pass that right on).');
      }
    }
    await c.query(`ALTER ROLE rivecore_app SET statement_timeout = '15s'`);
    await c.query(`ALTER ROLE rivecore_app SET idle_in_transaction_session_timeout = '30s'`);
    // Neon keeps its own record of who owns a database, so the owner stays and the migrations get what they need.
    await c.query(`REVOKE ALL ON DATABASE ${db} FROM PUBLIC`);
    await c.query(`GRANT CONNECT, CREATE, TEMPORARY ON DATABASE ${db} TO rivecore_owner`);
    await c.query(`GRANT CONNECT ON DATABASE ${db} TO rivecore_app`);
    await c.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
    await c.query('GRANT USAGE ON SCHEMA public TO rivecore_owner, rivecore_exec');
    await c.query('CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public');
    await c.query('COMMIT');
  });

  const as = (user, pass) => Object.assign(new URL(admin.href), { username: user, password: pass });
  const ownerUrl = as('rivecore_owner', owner), appUrl = as('rivecore_app', app);
  // Both can sign in, and neither can do more than it should, before anything depends on them.
  for (const url of [ownerUrl, appUrl]) await run(url, async (c) => {
    const { rows: [me] } = await c.query(`SELECT rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb AS powerful FROM pg_roles WHERE rolname = current_user`);
    if (me.powerful) throw new Error(`${url.username} has more rights than it should.`);
  });

  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const line = (key, type) => key.export({ type, format: 'pem' }).trim().replace(/\n/g, '\\n');
  const key = () => randomBytes(32).toString('base64');
  const render = { DATABASE_URL: appUrl.href, JWT_PRIVATE_KEY: line(privateKey, 'pkcs8'), JWT_PUBLIC_KEY: line(publicKey, 'spki'), DATA_ENCRYPTION_KEY: key() };
  mkdirSync(dir, { recursive: true });
  writeFileSync(envFile, `# PRODUCTION SECRETS. Never commit or share. Keep a copy in a password manager.\nNODE_ENV=production\nAPP_URL='${appAddress}'\nDATABASE_MIGRATION_URL='${ownerUrl.href}'\n${Object.entries(render).map(([k, v]) => `${k}='${v}'`).join('\n')}\nBACKUP_KEY='${key()}'\n`, { mode: 0o600 });
  writeFileSync(pasteFile, `PRODUCTION SECRETS. Never commit or share. Save them in a password manager, then delete this file.

=== GitHub: Settings > Secrets and variables > Actions > New repository secret ===

Name:   NEON_DATABASE_MIGRATION_URL
Value:
${ownerUrl.href}


=== Render: asked for when you create the Blueprint. Each value is one line. ===

${Object.entries(render).map(([k, v]) => `${k}\n${v}\n`).join('\n')}
SMTP_URL    (from Brevo: SMTP & API > SMTP. Write @ in the login as %40)
smtp://LOGIN:KEY@smtp-relay.brevo.com:2525

MAIL_FROM   (an address that is verified in Brevo)
RiveCoreHealth <you@example.com>
`, { mode: 0o600 });
  console.log(`\nThe database is ready for the migrations. The values for GitHub and Render are in\n  ${pasteFile}`);
} catch (err) {
  fail(`Setup failed: ${err.message}`);
}
