import { Injectable, signal } from '@angular/core';

export interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly toasts = signal<readonly Toast[]>([]);
  private seq = 0;

  success = (text: string) => this.show(text, 'success', 5000);
  info = (text: string) => this.show(text, 'info', 5000);
  /** Errors stay until dismissed: nobody should miss one while looking at a patient. */
  error = (text: string) => this.show(text, 'error', 0);

  dismiss(id: number): void {
    this.toasts.update((all) => all.filter((t) => t.id !== id));
  }
  private show(text: string, kind: Toast['kind'], ms: number): void {
    const id = ++this.seq;
    this.toasts.update((all) => [...all.slice(-3), { id, kind, text }]);
    if (ms) setTimeout(() => this.dismiss(id), ms);
  }
}
