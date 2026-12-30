import { z } from 'zod';
import { PASSWORD_MIN } from './codes';

/** Sign-in, links and own account. The same endpoints serve staff and platform admins: /auth/{realm}/... */

const email = z.email().max(254);
const newPassword = z.string().min(PASSWORD_MIN).max(200);
const token = z.string().min(20).max(200);
/** Six digits, or a recovery code such as "k7mq-x2vd-9hwt". */
const code = z.string().trim().min(6).max(40);

export const signInSchema = z.object({ email: z.string().trim().min(1).max(254), password: z.string().min(1).max(200) });
export const codeSchema = z.object({ challenge: token, code });
export const forgotPasswordSchema = z.object({ email });
/** Staff: six digits by email instead of the password. Asking for one takes the same body as a forgotten password. */
export const emailCodeSchema = z.object({ email, code: z.string().trim().regex(/^\d{3}\s?\d{3}$/).transform((s) => s.replace(/\s/, '')) });
export const linkSchema = z.object({ token });
export const setPasswordSchema = z.object({ token, password: newPassword });
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(200), newPassword });
export const confirmPasswordSchema = z.object({ password: z.string().min(1).max(200) });
export const confirmCodeSchema = z.object({ code });

/** Kept in memory by the web app; the refresh token is in an httpOnly cookie. */
export interface Session {
  accessToken: string;
  /** Seconds. */
  expiresIn: number;
  user: { id: string; fullName: string; email: string };
}
/** Answer to a refresh when there is no session any more: why. */
export interface SessionOver { ended: 'replaced' | 'ended' | 'idle' }
/** Planned maintenance; staff cannot work from `startsAt` on. */
export interface ServiceNotice { message: string; startsAt: string; until: string | null }
export interface TwoStepSetup {
  secret: string;
  /** Data URL of the QR code. */
  qr: string;
}
export type SignInResult =
  | { step: 'signed_in'; session: Session; recoveryCodes?: string[] }
  | { step: 'code'; challenge: string }
  | { step: 'setup'; challenge: string; setup: TwoStepSetup }
  /** The password was a temporary one. The challenge is the token of set-password. */
  | { step: 'new_password'; challenge: string; email: string; fullName: string };
/** The steps with a code from the phone. */
export type CodeStep = Extract<SignInResult, { step: 'code' | 'setup' }>;

export const linkInfoSchema = z.object({
  kind: z.enum(['invitation', 'password_reset', 'new_password']),
  email: z.string(),
  fullName: z.string(),
  organisation: z.string(),
});
export type LinkInfo = z.infer<typeof linkInfoSchema>;

export const deviceSchema = z.object({
  id: z.uuid(),
  device: z.string().nullable(),
  ip: z.string().nullable(),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  current: z.boolean(),
});
export type Device = z.infer<typeof deviceSchema>;
export interface TwoStepState {
  on: boolean;
  recoveryCodesLeft: number;
  /** The clinic requires it for this person's role: it cannot be turned off. */
  required: boolean;
}
