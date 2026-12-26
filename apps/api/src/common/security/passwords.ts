import { createHash } from 'node:crypto';
import argon2 from 'argon2';
import { AppError } from '../errors';

// Argon2id, above the OWASP minimum (19 MiB, 2 passes).
const OPTIONS = { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 } as const;

/** Two at once: each takes 64 MiB and a worker thread, so a burst of sign-ins cannot exhaust a small server. */
let free = 2;
const waiting: (() => void)[] = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (free > 0) free--;
  else await new Promise<void>((resolve) => waiting.push(resolve)); // the finished one hands its place over
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else free++;
  }
}

export const hashPassword = (password: string) => slot(() => argon2.hash(password, OPTIONS));

let dummy: Promise<string> | undefined;
/** Without a hash (unknown email) a dummy is checked, so the time taken says nothing (P-5). */
export async function verifyPassword(hash: string | null | undefined, password: string): Promise<boolean> {
  dummy ??= hashPassword('no-such-account');
  const against = hash ?? (await dummy);
  const ok = await slot(() => argon2.verify(against, password)).catch(() => false);
  return ok && !!hash;
}

const weak = (message: string) => new AppError(400, 'weak_password', message, [{ path: 'password', message }]);

/** Length is checked by the contract. This refuses the guessable and, when enabled, the leaked. */
export async function assertGoodPassword(password: string, email: string, checkBreaches: boolean): Promise<void> {
  const p = password.toLowerCase();
  const local = email.split('@')[0].toLowerCase();
  if (new Set(p).size < 5 || (local.length >= 4 && p.includes(local)) || /rivecore|password|123456|qwerty/.test(p)) {
    throw weak('This password is easy to guess. Try four unrelated words.');
  }
  if (checkBreaches && (await isBreached(password))) {
    throw weak('This password has appeared in a data leak. Please choose another.');
  }
}

/** Have I Been Pwned, k-anonymity: only the first 5 characters of a SHA-1 leave the server. If it is down, carry on. */
async function isBreached(password: string): Promise<boolean> {
  const sha = createHash('sha1').update(password).digest('hex').toUpperCase();
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${sha.slice(0, 5)}`, {
      headers: { 'Add-Padding': 'true' }, signal: AbortSignal.timeout(2000),
    });
    return res.ok && (await res.text()).split(/\r?\n/).some((l) => l.startsWith(sha.slice(5)) && !l.endsWith(':0'));
  } catch {
    return false;
  }
}
