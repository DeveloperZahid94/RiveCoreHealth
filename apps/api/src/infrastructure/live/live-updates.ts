import type { Response } from 'express';

export interface LiveEvent {
  tenantId: string;
  branchId: string | null;
  event: string;
}
interface Listener {
  tenantId: string;
  branchId: string;
  sessionId: string;
  res: Response;
}
/** More tabs than anybody uses. The oldest makes room, and asks again when somebody looks at it. */
const PER_SESSION = 8;

/**
 * Tells open screens that something changed (docs 2.10): one long answer per screen, as
 * server-sent events. Only the name of the event is sent; the screen then asks the API again,
 * which checks access as always.
 */
export class LiveUpdates {
  private readonly listeners = new Set<Listener>();

  /** `stillOpen` is asked every 25 seconds: after signing out nothing more is sent. */
  open(res: Response, tenantId: string, branchId: string, sessionId: string, stillOpen: () => Promise<boolean>): void {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' }); // no-transform: not compressed, so not held back
    res.write(': open\n\n');
    const listener = { tenantId, branchId, sessionId, res }, mine = [...this.listeners].filter((l) => l.sessionId === sessionId);
    if (mine.length >= PER_SESSION) mine[0].res.end();
    this.listeners.add(listener);
    const beat = setInterval(() => void stillOpen().catch(() => true).then((ok) => (ok ? res.write(': still here\n\n') : res.end())), 25_000);
    // Access to the branch is checked when the stream opens, so it opens again now and then.
    const end = setTimeout(() => res.end(), 15 * 60_000);
    res.on('close', () => {
      clearInterval(beat);
      clearTimeout(end);
      this.listeners.delete(listener);
    });
  }
  publish(events: readonly LiveEvent[]): void {
    for (const l of this.listeners) {
      const names = new Set(events.filter((e) => e.tenantId === l.tenantId && (e.branchId === null || e.branchId === l.branchId)).map((e) => e.event));
      for (const name of names) l.res.write(`data: ${name}\n\n`);
    }
  }
  close(): void {
    for (const l of this.listeners) l.res.end();
  }
}
