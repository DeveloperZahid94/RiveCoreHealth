import { randomBytes } from 'node:crypto';
import { assertGoodPassword, hashPassword, verifyPassword } from './passwords';
import { hashRecoveryCode, newRecoveryCodes, SecretBox } from './secrets';
import { newTotpSecret, totpCode, verifyTotp } from './totp';

describe('two-step codes', () => {
  // RFC 6238 appendix B, SHA-1, last six digits. The secret is "12345678901234567890".
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  it.each([[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']])('matches the standard at %i s', (s, code) => {
    expect(totpCode(secret, Math.floor(s / 30))).toBe(code);
  });
  it('allows one step of clock drift, not two, and nothing that is not six digits', () => {
    const now = 1_800_000_000_000, step = now / 30_000;
    expect([-2, -1, 0, 1, 2].map((d) => verifyTotp(secret, totpCode(secret, step + d), now))).toEqual([null, step - 1, step, step + 1, null]);
    expect(verifyTotp(secret, ` ${totpCode(secret, step).replace(/(...)/, '$1 ')}`, now)).toBe(step);
    expect(verifyTotp(secret, 'abcdef', now)).toBeNull();
    expect(newTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });
});

it('encrypts for one owner only, and notices changes', () => {
  const box = new SecretBox(randomBytes(32));
  const value = box.encrypt('secret', 'a');
  expect(value).not.toContain('secret');
  expect(box.decrypt(value, 'a')).toBe('secret');
  expect(() => box.decrypt(value, 'b')).toThrow();
  expect(() => new SecretBox(randomBytes(32)).decrypt(value, 'a')).toThrow();
});

it('accepts a recovery code however it is typed', () => {
  const [code, other] = newRecoveryCodes();
  expect(hashRecoveryCode(` ${code.toUpperCase().replaceAll('-', ' ')}`)).toEqual(hashRecoveryCode(code));
  expect(hashRecoveryCode(other)).not.toEqual(hashRecoveryCode(code));
});

it('checks passwords, also many at once and for unknown accounts', async () => {
  const hash = await hashPassword('four unrelated words');
  expect(hash).toMatch(/^\$argon2id\$/);
  const all = await Promise.all([
    verifyPassword(hash, 'four unrelated words'), verifyPassword(hash, 'wrong'), verifyPassword(undefined, 'no-such-account'), verifyPassword(hash, 'four unrelated words'),
  ]);
  expect(all).toEqual([true, false, false, true]);
});

it('refuses guessable passwords', async () => {
  for (const p of ['aaaaaaaaaaaa', 'Password-2026!', 'olive.owner99']) {
    await expect(assertGoodPassword(p, 'olive.owner@example.test', false)).rejects.toMatchObject({ code: 'weak_password' });
  }
  await expect(assertGoodPassword('copper lantern drift', 'olive.owner@example.test', false)).resolves.toBeUndefined();
});
