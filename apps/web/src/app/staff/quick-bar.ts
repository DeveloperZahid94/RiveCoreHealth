import { afterNextRender, ChangeDetectionStrategy, Component, inject, Injector, signal, viewChild } from '@angular/core';
import { Dialog, Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { CheckButton } from './attendance/check-button';
import { ClinicStore } from './clinic.store';
import { NewMenu } from './new-menu';
import { PatientFinder } from './patients/patient-finder';
import { ShortcutKeys } from './shortcuts';

/** In the header of every staff page: find a patient (Ctrl+K), create something new. */
@Component({
  selector: 'rc-quick-bar',
  imports: [CheckButton, Dialog, Icon, NewMenu, PatientFinder, ShortcutKeys, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'key($event)' },
  template: `
    <rc-check-button />
    @if (store.can('patient.view')) {
      <button type="button" class="rc-btn" aria-keyshortcuts="Control+K" (click)="open()"><rc-icon name="search" /><span>{{ 'staff.quick.find' | t }}</span><kbd aria-hidden="true">Ctrl K</kbd></button>
    }
    <rc-new-menu />
    <rc-shortcuts />
    <rc-dialog #finder [heading]="'staff.quick.find' | t" (closed)="shown.set(false)">
      @if (shown()) {<rc-patient-finder (picked)="dialog().close()" />}
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.close' | t }}</button>
    </rc-dialog>
  `,
  styles: `
    :host { display: flex; gap: var(--rc-space-2); }
    kbd { padding: 0 var(--rc-space-1); border: 1px solid var(--rc-border); border-radius: var(--rc-radius); color: var(--rc-text-muted); font: inherit; font-size: var(--rc-text-xs); }
    @media (max-width: 1024px) { kbd { display: none; } }
    @media (max-width: 600px) {
      rc-new-menu { display: none; }
      button.rc-btn span { position: absolute; overflow: hidden; inline-size: 1px; block-size: 1px; clip-path: inset(50%); white-space: nowrap; } /* still its name */
      button.rc-btn[aria-keyshortcuts] { inline-size: var(--rc-target); padding: 0; border-color: transparent; background: none; box-shadow: none; }
    }
  `,
})
export class QuickBar {
  protected readonly store = inject(ClinicStore);
  protected readonly dialog = viewChild.required<Dialog>('finder');
  /** The finder exists only while open, so what was searched for does not stay on the screen. */
  protected readonly shown = signal(false);

  private readonly injector = inject(Injector);

  protected open(): void {
    if (this.shown()) return;
    this.shown.set(true);
    // Once the search field is there, so that it gets the focus.
    afterNextRender(() => this.dialog().open(), { injector: this.injector });
  }
  protected key(e: KeyboardEvent): void {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'k' || !this.store.can('patient.view')) return;
    e.preventDefault(); // the browser's own search
    if (!document.querySelector('dialog[open]')) this.open();
  }
}
