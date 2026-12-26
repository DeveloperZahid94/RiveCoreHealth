import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** 24 x 24 stroke icons. Add a path here when a screen needs one. */
const PATHS = {
  alert: 'M12 3 2 20h20L12 3ZM12 10v4M12 17v.5',
  building: 'M4 21V4h11v17M15 9h5v12M2 21h20M8 8h3M8 12h3M8 16h3',
  calendar: 'M4 6h16v15H4zM4 11h16M8 3v5M16 3v5',
  check: 'm5 13 4 4L19 7',
  close: 'M6 6l12 12M18 6 6 18',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 11v5M12 8v-.5',
  menu: 'M4 7h16M4 12h16M4 17h16',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-4-4',
} as const;
export type IconName = keyof typeof PATHS;

/** Decorative by default: put the meaning in text next to it, or in the button's aria-label. */
@Component({
  selector: 'rc-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="path()" /></svg>`,
  styles: `
    :host { display: inline-flex; flex: none; inline-size: 1.4em; block-size: 1.4em; }
    svg { inline-size: 100%; block-size: 100%; fill: none; stroke: currentcolor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  `,
})
export class Icon {
  readonly name = input.required<IconName>();
  protected readonly path = computed(() => PATHS[this.name()]);
}
