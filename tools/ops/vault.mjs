/** What backup and restore share: encryption (AES-256-GCM, in pieces), checksums, and what a database holds. */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export function setting(name) {
  const v = process.env[name];
  if (!v) { console.error(`${name} is not set`); process.exit(1); }
  return v;
}
function key() {
  const k = Buffer.from(setting('BACKUP_KEY'), 'base64');
  if (k.length !== 32) { console.error('BACKUP_KEY must be 32 bytes in base64'); process.exit(1); }
  return k;
}
/** Which sets can go: names in order of time, as backup.mjs makes them. */
export function outdated(sets, now, keepDays) {
  const age = (s) => (now - Date.parse(s.slice(9).replace(/T(\d\d)(\d\d)(\d\d)Z/, 'T$1:$2:$3Z'))) / 86_400_000, day = (s) => s.slice(9, 19);
  return sets.slice(0, -3).filter((s, i) => age(s) > keepDays || (age(s) > 2 && i > 0 && day(sets[i - 1]) === day(s)));
}
export const closed = async (child, name, fine = [0]) => {
  const [code] = await once(child, 'close');
  if (fine.includes(code)) return code;
  throw new Error(`${name} ended with ${code}`);
};

/**
 * Each piece of at most 1 MiB is sealed for itself, with its number and whether it is the last one: a changed,
 * missing, moved or cut-off piece is found before any of it is used. Layout: "RCB1", 8 random bytes, then [length, piece, tag].
 */
const PIECE = 1 << 20;
const nonce = (salt, n, last) => { const b = Buffer.alloc(12); salt.copy(b, 0, 0, 7); b[7] = last ? 1 : 0; b.writeUInt32BE(n, 8); return b; };
export function seal() {
  const k = key(), salt = randomBytes(8);
  // A key of its own for every file, so that numbers of pieces never repeat under one key.
  const own = createHash('sha256').update(k).update(salt).digest();
  let held = Buffer.alloc(0), n = 0, begun = false;
  const piece = (out, data, last) => {
    const c = createCipheriv('aes-256-gcm', own, nonce(salt, n++, last)), body = Buffer.concat([c.update(data), c.final()]), size = Buffer.alloc(4);
    size.writeUInt32BE((body.length | (last ? 0x80000000 : 0)) >>> 0);
    out.push(Buffer.concat([size, body, c.getAuthTag()]));
  };
  const begin = (out) => { if (!begun) out.push(Buffer.concat([Buffer.from('RCB1'), salt])); begun = true; };
  return new Transform({
    transform(chunk, _e, next) {
      begin(this);
      held = Buffer.concat([held, chunk]);
      while (held.length > PIECE) { piece(this, held.subarray(0, PIECE), false); held = held.subarray(PIECE); }
      next();
    },
    flush(next) { begin(this); piece(this, held, true); next(); },
  });
}
export function unseal() {
  const k = key();
  let held = Buffer.alloc(0), own, salt, n = 0, ended = false;
  return new Transform({
    transform(chunk, _e, next) {
      held = Buffer.concat([held, chunk]);
      try {
        if (!own) {
          if (held.length < 12) return next();
          if (held.subarray(0, 4).toString() !== 'RCB1') throw new Error('This is not one of our backups');
          salt = Buffer.from(held.subarray(4, 12));
          own = createHash('sha256').update(k).update(salt).digest();
          held = held.subarray(12);
        }
        while (held.length >= 4) {
          const head = held.readUInt32BE(0), last = head >= 0x80000000, size = head & 0x7fffffff;
          if (ended || size > PIECE) throw new Error('This backup is damaged');
          if (held.length < 4 + size + 16) break;
          const d = createDecipheriv('aes-256-gcm', own, nonce(salt, n++, last));
          d.setAuthTag(held.subarray(4 + size, 20 + size));
          this.push(Buffer.concat([d.update(held.subarray(4, 4 + size)), d.final()]));
          held = held.subarray(20 + size);
          ended = last;
        }
        next();
      } catch (e) { next(new Error(e.message.includes('authenticate') ? 'Wrong key, or the backup is damaged' : e.message)); }
    },
    flush(next) { next(ended && !held.length ? null : new Error('This backup is cut off')); },
  });
}

/** The list of a set's parts, signed: a part of another day cannot be slipped in without the key. */
const sign = (m) => createHmac('sha256', key()).update(`manifest\n${JSON.stringify([m.format, m.name, m.takenAt, m.parts])}`).digest();
export const signed = (m) => ({ ...m, mac: sign(m).toString('hex') });
export const genuine = (m) => { const mac = Buffer.from(String(m.mac), 'hex'), right = sign(m); return mac.length === right.length && timingSafeEqual(mac, right); };

/** Sends the stream on, and tells its size and checksum. */
export async function measured(...streams) {
  const hash = createHash('sha256');
  let bytes = 0;
  const meter = new Transform({ transform(c, _e, next) { hash.update(c); bytes += c.length; next(null, c); } });
  await pipeline(...streams.slice(0, -1), meter, streams.at(-1));
  return { bytes, sha256: hash.digest('hex') };
}

/** Rows of every table, sums that must agree, and the newest migration. */
export async function contents(db) {
  const { rows } = await db.query(`SELECT c.oid::regclass::text AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r' AND n.nspname IN ('meta', 'auth', 'core', 'clinic', 'patient', 'sched', 'emr', 'inv', 'bill') ORDER BY 1`);
  const tables = {};
  for (const { name } of rows) tables[name] = Number((await db.query(`SELECT count(*) AS n FROM ${name}`)).rows[0].n);
  const { rows: [sums] } = await db.query(`SELECT (SELECT coalesce(sum(total), 0) FROM bill.invoices)::text AS invoiced, (SELECT coalesce(sum(amount), 0) FROM bill.payments)::text AS paid,
     (SELECT coalesce(sum(quantity), 0) FROM inv.stock_ledger)::text AS ledger, (SELECT coalesce(sum(quantity), 0) FROM inv.stock_balances)::text AS stock, (SELECT max(version)::text FROM meta.schema_migrations) AS migration`);
  return { tables, sums };
}
