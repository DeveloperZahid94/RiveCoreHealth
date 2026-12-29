import { afterNextRender, DestroyRef, Directive, ElementRef, inject } from '@angular/core';

/**
 * Every `table.rc-table` with three columns or more: on a phone its rows are shown as cards (styles in _components.scss).
 * Writes each column's name on its cells, also for rows that come later, and names the roles,
 * because Safari forgets that a table shown as blocks is a table.
 */
// By class, on purpose: a table with our look cannot forget it.
// eslint-disable-next-line @angular-eslint/directive-selector
@Directive({ selector: 'table.rc-table' })
export class TableCards {
  private readonly table = inject<ElementRef<HTMLTableElement>>(ElementRef).nativeElement;

  constructor() {
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      this.write();
      const watch = new MutationObserver(() => this.write());
      watch.observe(this.table, { childList: true, characterData: true, subtree: true });
      destroyed.onDestroy(() => watch.disconnect());
    });
  }
  private write(): void {
    const names = Array.from(this.table.tHead?.rows[0]?.cells ?? []).flatMap((c) => [c.textContent.trim(), ...Array<string>(c.colSpan - 1).fill('')]);
    this.table.classList.toggle('rc-table-cards', names.length > 2);
    if (names.length < 3) return;
    set(this.table, 'role', 'table');
    for (const part of [this.table.tHead, ...Array.from(this.table.tBodies), this.table.tFoot]) if (part) set(part, 'role', 'rowgroup');
    for (const row of Array.from(this.table.rows)) {
      const head = row.parentElement === this.table.tHead;
      set(row, 'role', 'row');
      let at = 0;
      for (const cell of Array.from(row.cells)) {
        set(cell, 'role', head ? 'columnheader' : cell.tagName === 'TH' ? 'rowheader' : 'cell');
        // The first cell is the card's title; a cell over several columns speaks for itself.
        // Buttons say themselves what they do.
        const buttons = cell.childElementCount > 0 && !cell.querySelector(':scope > :not(button, a.rc-btn, .rc-spoken)') && !Array.from(cell.childNodes).some((n) => n.nodeType === 3 && n.nodeValue?.trim());
        set(cell, 'data-actions', !head && at > 0 && buttons ? '' : null);
        set(cell, 'data-label', head || at === 0 || cell.colSpan > 1 || buttons ? null : names[at] || null);
        set(cell, 'data-empty', !head && !cell.textContent.trim() && !cell.firstElementChild ? '' : null);
        at += cell.colSpan;
      }
    }
  }
}
function set(el: Element, name: string, value: string | null): void {
  if (value === null) el.removeAttribute(name);
  else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}
