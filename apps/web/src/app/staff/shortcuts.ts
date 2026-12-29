import { ChangeDetectionStrategy, Component, computed, inject, Injectable, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Dialog } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from './clinic.store';

const KEY = 'rc.keys', WAIT_MS = 1500;
interface Shortcut { keys: string; label: string; link: string }

/** Two keys one after the other (docs 7.9). They can be switched off on this device: speech input and tremor type letters by accident (WCAG 2.1.4). */
@Injectable({ providedIn: 'root' })
export class Shortcuts {
  private readonly store = inject(ClinicStore);
  readonly on = signal(localStorage.getItem(KEY) !== 'off');
  readonly list = computed((): Shortcut[] => {
    const s = this.store, books = s.schedules() && !s.readOnly();
    return [
      ...(s.can('patient.manage') && !s.readOnly() ? [{ keys: 'np', label: 'staff.new.patient', link: '/patients/new' }] : []),
      ...(books ? [{ keys: 'na', label: 'staff.new.appointment', link: '/appointments/new' }, { keys: 'nw', label: 'staff.new.walkIn', link: '/appointments/walk-in' }] : []),
      { keys: 'gt', label: 'staff.nav.today', link: '/' },
      ...(s.schedules() ? [{ keys: 'gc', label: 'staff.calendar.title', link: '/appointments' }, { keys: 'gq', label: 'staff.queue.title', link: '/appointments/queue' }] : []),
      ...(s.dispenses() ? [{ keys: 'gp', label: 'staff.nav.pharmacy', link: '/pharmacy' }] : []),
    ];
  });
  switch(on: boolean): void {
    localStorage.setItem(KEY, on ? 'on' : 'off');
    this.on.set(on);
  }
}

/** The list of keys with their switch: in the dialog behind "?", and in the guide. */
@Component({
  selector: 'rc-shortcut-list',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <label class="rc-check"><input type="checkbox" [checked]="keys.on()" (change)="keys.switch($any($event.target).checked)" />{{ 'staff.keys.on' | t }}</label>
    <dl>
      @if (store.can('patient.view')) {<div><dt><kbd>Ctrl</kbd> + <kbd>K</kbd></dt><dd>{{ 'staff.quick.find' | t }}</dd></div>}
      @if (keys.on()) {
        @for (s of keys.list(); track s.keys) {<div><dt><kbd>{{ s.keys[0].toUpperCase() }}</kbd> {{ 'staff.keys.then' | t }} <kbd>{{ s.keys[1].toUpperCase() }}</kbd></dt><dd>{{ s.label | t }}</dd></div>}
        <div><dt><kbd>?</kbd></dt><dd>{{ 'staff.keys.title' | t }}</dd></div>
      }
      @if (store.can('emr.write')) {
        <div><dt><kbd>Ctrl</kbd> + <kbd>S</kbd></dt><dd>{{ 'staff.keys.save' | t }}</dd></div>
        <div><dt><kbd>Ctrl</kbd> + <kbd>Enter</kbd></dt><dd>{{ 'staff.keys.sign' | t }}</dd></div>
      }
      <div><dt><kbd>Esc</kbd></dt><dd>{{ 'staff.keys.close' | t }}</dd></div>
    </dl>
  `,
  styles: `
    dl { display: grid; margin: 0; }
    dl div { display: grid; grid-template-columns: 9rem 1fr; align-items: center; gap: var(--rc-space-3); min-block-size: var(--rc-target); border-block-end: 1px solid var(--rc-border); }
    dd { margin: 0; }
    kbd { padding: 0 var(--rc-space-2); border: 1px solid var(--rc-border-strong); border-radius: var(--rc-radius); font: inherit; font-weight: 600; }
  `,
})
export class ShortcutList {
  protected readonly keys = inject(Shortcuts);
  protected readonly store = inject(ClinicStore);
}

const TOPIC: [string, string][] = [['/appointments', 'appointments'], ['/patients', 'patients'], ['/visits', 'visits'], ['/billing', 'billing'], ['/pharmacy', 'pharmacy'], ['/inventory', 'stock'], ['/reports', 'reports'], ['/expenses', 'expenses'], ['/my', 'time'], ['/team', 'team'], ['/settings', 'settings']];

/** Listens on every staff page. Letters typed into a field, or while a dialog is open, are only letters. */
@Component({
  selector: 'rc-shortcuts',
  imports: [Dialog, RouterLink, ShortcutList, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'key($event)' },
  template: `
    <rc-dialog [heading]="'staff.keys.title' | t" (closed)="shown.set(false)">
      @if (shown()) {<rc-shortcut-list />}
      <a rcDialogActions class="rc-btn" routerLink="/help" [fragment]="topic()" (click)="dialog().close()">{{ 'staff.keys.guide' | t }}</a>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.close' | t }}</button>
    </rc-dialog>
  `,
})
export class ShortcutKeys {
  private readonly keys = inject(Shortcuts);
  private readonly router = inject(Router);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly shown = signal(false);
  protected readonly topic = signal<string | undefined>(undefined);
  private first = '';
  private at = 0;

  protected key(e: KeyboardEvent): void {
    const el = e.target as HTMLElement;
    if (!this.keys.on() || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing || el.closest?.('input, textarea, select, [contenteditable], dialog') || document.querySelector('dialog[open]')) return void (this.first = '');
    if (e.key === '?') {
      e.preventDefault();
      this.first = '';
      this.topic.set(TOPIC.find(([path]) => this.router.url.startsWith(path))?.[1]);
      this.shown.set(true);
      return this.dialog().open();
    }
    const letter = e.key.toLowerCase(), found = Date.now() - this.at < WAIT_MS && this.keys.list().find((s) => s.keys === this.first + letter);
    this.first = letter.length === 1 ? letter : '';
    this.at = Date.now();
    if (!found) return;
    e.preventDefault();
    this.first = '';
    void this.router.navigateByUrl(found.link);
  }
}
