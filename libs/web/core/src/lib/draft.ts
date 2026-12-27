import { signal } from '@angular/core';
import { ApiError } from './api';

/** `failed` is tried again by itself or after the next change; `blocked` needs a decision. */
export type DraftState = 'saved' | 'waiting' | 'saving' | 'failed' | 'blocked';

/**
 * Saves clinical text while it is written (rule C-2): two seconds after the last change, at the
 * latest ten seconds after the first. What is not saved yet lives in memory only (P-10), is
 * tried again when the connection fails, and is never thrown away.
 */
export class Draft {
  readonly state = signal<DraftState>('saved');
  readonly savedAt = signal<Date | null>(null);
  readonly problem = signal<ApiError | null>(null);
  private changed = false;
  private firstChange = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<boolean>;

  /** `save` sends everything as it is at that moment. */
  constructor(private readonly save: () => Promise<unknown>) {}

  readonly unsaved = () => this.changed || !!this.running;

  change(): void {
    if (!this.changed) this.firstChange = Date.now();
    this.changed = true;
    if (this.state() === 'blocked') return;
    if (!this.running) this.state.set('waiting');
    this.plan(Math.max(0, Math.min(2000, this.firstChange + 10_000 - Date.now())));
  }
  /** Saves now. True when nothing is left to save. */
  async flush(): Promise<boolean> {
    if (this.running) await this.running;
    while (this.changed && this.state() !== 'blocked') if (!(await this.run())) return false;
    return !this.changed;
  }
  /** After a decision about what blocked it. */
  resume(): void {
    this.problem.set(null);
    this.state.set(this.changed ? 'waiting' : 'saved');
    if (this.changed) this.plan(0);
  }
  /** The text on the screen was replaced by what the server has. */
  reset(): void {
    this.stop();
    this.changed = false;
    this.problem.set(null);
    this.state.set('saved');
  }
  stop(): void {
    clearTimeout(this.timer);
  }

  private plan(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void (this.running ? this.plan(200) : this.changed && this.run()), ms);
  }
  private run(): Promise<boolean> {
    const work = this.send().finally(() => (this.running = undefined));
    return (this.running = work);
  }
  private async send(): Promise<boolean> {
    clearTimeout(this.timer);
    this.changed = false;
    this.state.set('saving');
    try {
      await this.save();
      this.savedAt.set(new Date());
      this.problem.set(null);
      this.state.set(this.changed ? 'waiting' : 'saved');
      return true;
    } catch (e) {
      this.changed = true;
      const error = e instanceof ApiError ? e : null, status = error?.status ?? 0;
      this.problem.set(error);
      // Refused for what it is: the same request would be refused again.
      const refused = [403, 404, 409, 422].includes(status);
      this.state.set(refused ? 'blocked' : 'failed');
      if (!refused && status !== 400) this.plan(5000);
      return false;
    }
  }
}
