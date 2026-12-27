import { effect, inject, type Signal } from '@angular/core';
import { API_BASE, CLIENT_HEADER } from '@rivecore/contracts';
import { StaffAuth } from '@rivecore/web-core';

/**
 * Calls `changed` when something named in `events` happened in the branch, on any computer.
 * The server sends names only; the page asks for its data again (docs 2.10). After a lost
 * connection it also calls, because something may have been missed.
 */
export function onLiveChange(branch: Signal<string | undefined>, events: readonly string[], changed: () => void): void {
  const auth = inject(StaffAuth);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(changed, 150); // one booking can be several events
  };

  effect((onCleanup) => {
    const id = branch();
    if (!id) return;
    const stop = new AbortController();
    onCleanup(() => {
      stop.abort();
      clearTimeout(timer);
    });
    void listen(id, stop.signal);
  });

  async function listen(id: string, signal: AbortSignal): Promise<void> {
    let pause = 1000, first = true;
    while (!signal.aborted) {
      try {
        const token = auth.session()?.accessToken;
        const res = await fetch(`${API_BASE}/staff/branches/${id}/live`, { signal, headers: { [CLIENT_HEADER]: '1', Authorization: `Bearer ${token}` } });
        if (res.status === 401 && !(await auth.refresh())) return;
        if (res.ok && res.body) {
          if (!first) soon();
          first = false;
          pause = 1000;
          const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
          for (let rest = ''; ; ) {
            const { value, done } = await reader.read();
            if (done) break;
            const lines = (rest + value).split('\n');
            rest = lines.pop() ?? '';
            if (lines.some((l) => l.startsWith('data: ') && events.includes(l.slice(6)))) soon();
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
