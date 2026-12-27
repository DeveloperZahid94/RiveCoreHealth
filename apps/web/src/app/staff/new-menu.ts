import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from './clinic.store';

/** "New" in the header: what this person can create. */
@Component({
  selector: 'rc-new-menu',
  imports: [Icon, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:click)': 'outside($event)', '(keydown.escape)': 'close(true)' },
  template: `
    @if (items().length) {
      <details #menu>
        <summary class="rc-btn"><rc-icon name="plus" />{{ 'staff.new.title' | t }}</summary>
        <ul>@for (i of items(); track i.link) {<li><a [routerLink]="i.link" (click)="close()">{{ i.label | t }}</a></li>}</ul>
      </details>
    }
  `,
  styles: `
    details { position: relative; }
    summary { list-style: none; }
    summary::-webkit-details-marker { display: none; }
    ul { position: absolute; z-index: 30; inset-block-start: calc(100% + var(--rc-space-1)); inset-inline-end: 0; min-inline-size: 12rem; margin: 0; padding: var(--rc-space-1); border: 1px solid var(--rc-border); border-radius: var(--rc-radius); background: var(--rc-surface-raised); box-shadow: var(--rc-shadow-2); list-style: none; }
    a { display: flex; align-items: center; min-block-size: var(--rc-target); padding-inline: var(--rc-space-3); border-radius: var(--rc-radius); color: var(--rc-text); text-decoration: none; }
    a:hover { background: var(--rc-surface-sunken); }
  `,
})
export class NewMenu {
  private readonly store = inject(ClinicStore);
  private readonly menu = viewChild<ElementRef<HTMLDetailsElement>>('menu');
  protected readonly items = computed(() => [
    ...(this.store.schedules() ? [{ label: 'staff.new.appointment', link: '/appointments/new' }, { label: 'staff.new.walkIn', link: '/appointments/walk-in' }] : []),
    ...(this.store.can('patient.manage') ? [{ label: 'staff.new.patient', link: '/patients/new' }] : []),
    ...(this.store.has('billing') && this.store.can('billing.create') ? [{ label: 'staff.new.invoice', link: '/billing/new' }] : []),
    ...(this.store.dispenses() && !this.store.readOnly() ? [{ label: 'staff.new.sale', link: '/pharmacy/sale' }] : []),
  ]);
  protected close(focus = false): void {
    const el = this.menu()?.nativeElement;
    if (!el?.open) return;
    el.open = false;
    if (focus) el.querySelector('summary')?.focus();
  }
  protected outside(e: Event): void {
    if (!this.menu()?.nativeElement.contains(e.target as Node)) this.close();
  }
}
