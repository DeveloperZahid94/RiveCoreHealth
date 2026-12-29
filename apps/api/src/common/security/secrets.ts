import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt } from 'node:crypto';

/** For cookies and links. Only the hash is stored. */
export const newToken = () => randomBytes(32).toString('base64url');
/** Six digits, for an email. */
export const newCode = () => String(randomInt(1_000_000)).padStart(6, '0');
export const hashToken = (token: string) => createHash('sha256').update(token).digest();

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'; // no look-alikes
/** Such as "k7mq-x2vd-9hwt". */
const readable = () => Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');
/** Ten codes of 59 random bits: strong enough to store as a plain hash. */
export const newRecoveryCodes = () => Array.from({ length: 10 }, readable);
/** Easy to read out and to type. It meets PASSWORD_MIN, works for 7 days and opens no session. */
export const newTemporaryPassword = () => readable();
export const hashRecoveryCode = (code: string) => hashToken(code.toLowerCase().replace(/[^a-z0-9]/g, ''));

/** AES-256-GCM for the few secrets that must be read back. Bound to its owner, so a copied value is useless elsewhere. */
export class SecretBox {
  constructor(private readonly key: Buffer) {}
  encrypt(text: string, owner: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv).setAAD(Buffer.from(owner));
    const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return `v1.${Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')}`;
  }
  /** A keyed hash, for a secret that is short enough to be guessed from a plain one. */
  mac(text: string, owner: string): Buffer {
    return createHmac('sha256', this.key).update(`${owner}\n${text}`).digest();
  }
  decrypt(value: string, owner: string): string {
    const raw = Buffer.from(value.replace(/^v1\./, ''), 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12), { authTagLength: 16 })
      .setAAD(Buffer.from(owner)).setAuthTag(raw.subarray(12, 28));
    return decipher.update(raw.subarray(28), undefined, 'utf8') + decipher.final('utf8');
  }
}
