import { afterNextRender, ChangeDetectionStrategy, Component, inject, Injector, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Dialog, Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from './clinic.store';
import { PatientFinder } from './patients/patient-finder';

/** In the header of every staff page: find a patient (Ctrl+K), register one. */
@Component({
  selector: 'rc-quick-bar',
  imports: [Dialog, Icon, PatientFinder, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'key($event)' },
  template: `
    @if (store.can('patient.view')) {
      <button type="button" class="rc-btn" aria-keyshortcuts="Control+K" [attr.aria-label]="'staff.quick.find' | t" (click)="open()"><rc-icon name="search" /><span>{{ 'staff.quick.find' | t }}</span><kbd>Ctrl K</kbd></button>
      @if (store.can('patient.manage')) {<a class="rc-btn new" routerLink="/patients/new"><rc-icon name="plus" />{{ 'staff.patients.new' | t }}</a>}
    }
    <rc-dialog [heading]="'staff.quick.find' | t" (closed)="shown.set(false)">
      @if (shown()) {<rc-patient-finder (picked)="dialog().close()" />}
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.close' | t }}</button>
    </rc-dialog>
  `,
  styles: `
    :host { display: flex; gap: var(--rc-space-2); }
    kbd { padding: 0 var(--rc-space-1); border: 1px solid var(--rc-border); border-radius: var(--rc-radius); color: var(--rc-text-muted); font: inherit; font-size: var(--rc-text-xs); }
    @media (max-width: 1024px) { kbd, .new { display: none; } }
    @media (max-width: 600px) {
      button.rc-btn span { display: none; }
      button.rc-btn[aria-keyshortcuts] { inline-size: var(--rc-target); padding: 0; border-color: transparent; background: none; }
    }
  `,
})
export class QuickBar {
  protected readonly store = inject(ClinicStore);
  protected readonly dialog = viewChild.required(Dialog);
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
