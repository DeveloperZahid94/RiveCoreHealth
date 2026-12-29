import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { PortalStore } from './portal.store';

/** A prescription or bill, on the screen as on paper. */
@Component({
  selector: 'rc-portal-paper',
  imports: [Icon, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let h = head();
    <div class="screen rc-row"><a class="rc-btn" [routerLink]="store.base() + '/records'"><rc-icon name="back" />{{ 'portal.nav.records' | t }}</a><ng-content select="[paperActions]" /><button type="button" class="rc-btn" (click)="print()">{{ 'portal.print' | t }}</button></div>
    <article class="rc-stack">
      <header>@if (h.hasLogo) {<img [src]="store.url('/logo')" alt="" />}<div><strong>{{ h.legalName ?? h.clinic }}</strong><br />{{ h.branch }}@if (h.address) {<br /><span class="lines">{{ h.address }}</span>}@if (h.phone) {<br />{{ h.phone }}}</div></header>
      <h1>{{ heading() }}</h1><ng-content />
    </article>
  `,
  styles: `
    :host { display: block; } .screen { margin-block-end: var(--rc-space-4); } article { padding: var(--rc-space-6); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); }
    header { display: flex; align-items: center; gap: var(--rc-space-4); padding-block-end: var(--rc-space-3); border-block-end: 2px solid var(--rc-brand); } img { flex: none; max-inline-size: 8rem; block-size: 4rem; object-fit: contain; } h1 { font-size: var(--rc-text-xl); } .lines { white-space: pre-line; }
    @media (max-width: 600px) { article { padding: var(--rc-space-4); } } @media print { .screen { display: none; } article { padding: 0; border: 0; } }
  `,
})
export class PortalPaper {
  readonly heading = input.required<string>();
  readonly head = input.required<{ clinic: string; legalName: string | null; hasLogo: boolean; branch: string; address: string | null; phone: string | null }>();
  protected readonly store = inject(PortalStore);
  protected print = () => window.print();
}
