import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { AuthRealm } from '@rivecore/contracts';
import type { RealmAuth } from './realm-auth';

const WARN_MS = 60_000;
const key = (realm: AuthRealm) => `rc-active-${realm}`;

/** A time only, nothing about people. All tabs share it, and it survives closing the browser. */
export function noteActivity(realm: AuthRealm): void {
  try {
    localStorage.setItem(key(realm), String(Date.now()));
  } catch {
    // Storage is blocked: each tab then counts for itself.
  }
}

/**
 * Signs out a computer that was left open (docs 2.6). It protects an unattended screen; it is
 * not a server rule, because an idle page still refreshes its session.
 */
@Injectable({ providedIn: 'root' })
export class IdleService {
  /** Counts the last minute down; null while there is nothing to warn about. */
  readonly secondsLeft = signal<number | null>(null);
  private readonly router = inject(Router);
  private auth?: RealmAuth;
  private limit = 0;
  private last = 0;
  private ending = false;

  /** False when the limit passed while the app was closed; the person is then signed out. */
  start(auth: RealmAuth, minutes: number): boolean {
    this.limit = minutes * 60_000;
    if (!this.auth) {
      this.auth = auth;
      if (!this.lastActive()) this.active();
      for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel']) addEventListener(type, (e) => this.seen(e), { passive: true, capture: true });
      // Compares clock times, so waking from sleep counts as well.
      setInterval(() => this.check(), 1000);
    }
    return this.check();
  }
  /** "I'm still here." */
  active(): void {
    this.last = Date.now();
    if (this.auth) noteActivity(this.auth.realm);
    this.secondsLeft.set(null);
  }
  private seen(e: Event): void {
    const warning = this.secondsLeft() !== null;
    // A knock against the desk does not answer the question.
    if (warning ? e.type === 'pointerdown' || e.type === 'keydown' : Date.now() - this.last > 5000) this.active();
  }
  private lastActive(): number {
    let shared = 0;
    try {
      shared = Number(localStorage.getItem(key(this.auth?.realm ?? 'staff')) ?? 0);
    } catch {
      // as above
    }
    return Math.max(this.last, shared);
  }
  private check(): boolean {
    if (this.ending) return false;
    const left = this.limit - (Date.now() - this.lastActive());
    this.secondsLeft.set(left <= WARN_MS ? Math.max(0, Math.ceil(left / 1000)) : null);
    if (left > 0) return true;
    this.ending = true;
    const { auth, router } = this;
    // Without a connection the page is still cleared; the next visit finds the same old time.
    auth?.signOut(router.url).catch(() => auth.leave(router.url));
    return false;
  }
}
