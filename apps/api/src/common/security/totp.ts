import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Time-based codes (RFC 6238): SHA-1, 6 digits, 30 seconds. What every authenticator app supports. */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PERIOD_MS = 30_000;

/** 160 bits as 32 base-32 letters. */
export const newTotpSecret = () => Array.from(randomBytes(32), (b) => ALPHABET[b % 32]).join('');

function decode(secret: string): Buffer {
  let bits = '';
  for (const c of secret) bits += ALPHABET.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', decode(secret)).update(counter).digest();
  const n = mac.readUInt32BE(mac[19] & 15) & 0x7fffffff;
  return String(n % 1_000_000).padStart(6, '0');
}

/** The time step the code belongs to, or null. One step either way allows for a slow clock. */
export function verifyTotp(secret: string, code: string, now = Date.now()): number | null {
  const given = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(given)) return null;
  const current = Math.floor(now / PERIOD_MS);
  return [current, current - 1, current + 1].find((s) => timingSafeEqual(Buffer.from(totpCode(secret, s)), Buffer.from(given))) ?? null;
}

export const totpUri = (secret: string, email: string) =>
  `otpauth://totp/RiveCoreHealth:${encodeURIComponent(email)}?secret=${secret}&issuer=RiveCoreHealth`;
