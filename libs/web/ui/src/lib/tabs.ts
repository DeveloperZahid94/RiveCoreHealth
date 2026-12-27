import { Directive, ElementRef, inject } from '@angular/core';
import { RouterLinkActive } from '@angular/router';

/** For pages with `.rc-tabs`: on each link, beside routerLinkActive. A row wider than the screen scrolls until the open page is in sight. */
@Directive({ selector: 'a[rcTab]' })
export class Tab {
  constructor() {
    const a = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    inject(RouterLinkActive).isActiveChange.subscribe((on) => {
      const row = a.parentElement;
      // Only the row moves, never the page.
      if (on && row) requestAnimationFrame(() => row.scrollTo?.({ left: a.offsetLeft - row.offsetLeft - (row.clientWidth - a.offsetWidth) / 2 }));
    });
  }
}
