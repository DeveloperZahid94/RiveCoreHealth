import { effect, inject, Injectable, type Signal } from '@angular/core';
import { API_BASE, CLIENT_HEADER } from '@rivecore/contracts';
import { StaffAuth } from '@rivecore/web-core';

/** Gets the name of what happened; null after a lost connection, when something may have been missed. */
type Listener = (event: string | null) => void;
interface Stream { listeners: Set<Listener>; stop: AbortController; closing?: ReturnType<typeof setTimeout> }

/**
 * One connection for each branch, however many parts of a page listen. A browser opens only six
 * to one server over HTTP/1.1, for all its tabs together: more, and every other request waits.
 */
@Injectable({ providedIn: 'root' })
export class LiveStreams {
  private readonly auth = inject(StaffAuth);
  private readonly open = new Map<string, Stream>();

  /** Call the returned function to stop. */
  listen(branch: string, listener: Listener): () => void {
    let stream = this.open.get(branch);
    if (!stream) {
      this.open.set(branch, (stream = { listeners: new Set(), stop: new AbortController() }));
      void this.read(branch, stream);
    }
    const { listeners } = stream, mine = stream;
    clearTimeout(mine.closing);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size) return;
      // The next page usually listens too: it takes the connection over.
      mine.closing = setTimeout(() => this.close(branch, mine), 1000);
    };
  }
  private close(branch: string, stream: Stream): void {
    stream.stop.abort();
    if (this.open.get(branch) === stream) this.open.delete(branch);
  }
  private async read(branch: string, stream: Stream): Promise<void> {
    const { signal } = stream.stop, tell = (event: string | null) => stream.listeners.forEach((l) => l(event));
    let pause = 1000, first = true;
    while (!signal.aborted) {
      try {
        const token = this.auth.session()?.accessToken;
        const res = await fetch(`${API_BASE}/staff/branches/${branch}/live`, { signal, headers: { [CLIENT_HEADER]: '1', Authorization: `Bearer ${token}` } });
        if (res.status === 401 && !(await this.auth.refresh())) return this.close(branch, stream);
        if (res.ok && res.body) {
          if (!first) tell(null);
          first = false;
          pause = 1000;
          const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
          for (let rest = ''; ; ) {
            const { value, done } = await reader.read();
            if (done) break;
            const lines = (rest + value).split('\n');
            rest = lines.pop() ?? '';
            lines.filter((l) => l.startsWith('data: ')).forEach((l) => tell(l.slice(6)));
          }
        }
      } catch {
        // Offline, or the server restarts: the status bar says so when a request fails.
      }
      await new Promise((r) => setTimeout(r, pause));
      pause = Math.min(pause * 2, 30_000);
    }
  }
}

/**
 * Calls `changed` when something named in `events` happened in the branch, on any computer.
 * The server sends names only; the page asks for its data again (docs 2.10). After a lost
 * connection it also calls, because something may have been missed.
 */
export function onLiveChange(branch: Signal<string | undefined>, events: readonly string[], changed: () => void): void {
  const streams = inject(LiveStreams);
  effect((onCleanup) => {
    const id = branch();
    if (!id) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = streams.listen(id, (event) => {
      if (event !== null && !events.includes(event)) return;
      clearTimeout(timer);
      timer = setTimeout(changed, 150); // one booking can be several events
    });
    onCleanup(() => {
      stop();
      clearTimeout(timer);
    });
  });
}
