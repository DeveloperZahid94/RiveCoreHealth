import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** 24 x 24 stroke icons. Add a path here when a screen needs one. */
const PATHS = {
  alert: 'M12 3 2 20h20L12 3ZM12 10v4M12 17v.5',
  back: 'M19 12H5M11 6l-6 6 6 6',
  box: 'm12 3 8 4.500v9L12 21l-8-4.500v-9L12 3ZM4 7.500l8 4.500 8-4.500M12 12v9',
  building: 'M4 21V4h11v17M15 9h5v12M2 21h20M8 8h3M8 12h3M8 16h3',
  calendar: 'M4 6h16v15H4zM4 11h16M8 3v5M16 3v5',
  camera: 'M4 8h4l1.500-3h5L16 8h4v12H4zM12 10.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7Z',
  chevron: 'm6 9 6 6 6-6',
  check: 'm5 13 4 4L19 7',
  chart: 'M4 20h16M7 20v-7M12 20V5M17 20v-10',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3 2',
  close: 'M6 6l12 12M18 6 6 18',
  eye: 'M2 12c2.500-4.500 6-7 10-7s7.500 2.500 10 7c-2.500 4.500-6 7-10 7s-7.500-2.500-10-7ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  eyeOff: 'M2 12c2.500-4.500 6-7 10-7s7.500 2.500 10 7c-2.500 4.500-6 7-10 7s-7.500-2.500-10-7ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM4 3l16 18',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.300-1 .8-1 1.700M12 16.500v.5',
  home: 'M3 11.500 12 4l9 7.500M5.500 10v10h13V10M10 20v-6h4v6',
  image: 'M4 4h16v16H4zM4 16l4.500-4.500 4 4 2.500-2.500L20 18M15.500 7a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3Z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 11v5M12 8v-.5',
  layers: 'm12 3 9 5-9 5-9-5 9-5ZM3 13l9 5 9-5',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.5M4 12h.5M4 18h.5',
  lock: 'M6 11h12v10H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  moon: 'M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500Z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400',
  pause: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM10 9v6M14 9v6',
  phone: 'M5 4h4l2 5-2.500 1.500a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2Z',
  pin: 'M12 21c4.500-5 7-8.500 7-11.500a7 7 0 0 0-14 0C5 12.500 7.500 16 12 21ZM12 7a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5Z',
  download: 'M12 4v11M7 11l5 5 5-5M4 20h16',
  mail: 'M3 6h18v12H3zM3 7l9 7 9-7',
  menu: 'M4 7h16M4 12h16M4 17h16',
  money: 'M3 7h18v10H3zM12 9.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5ZM6 12h.5M17.500 12h.5',
  pill: 'M10.5 20.5a5 5 0 0 1-7-7l7-7a5 5 0 0 1 7 7l-7 7ZM7 10l7 7',
  play: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM10 8.500l5.500 3.500-5.500 3.500z',
  plus: 'M12 5v14M5 12h14',
  repeat: 'M4 12a7 7 0 0 1 12-5l3 3M19 5v5h-5M20 12a7 7 0 0 1-12 5l-3-3M5 19v-5h5',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-4-4',
  settings: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 4.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5ZM8 14.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5Z',
  signOut: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4 21c1-4 4-6 8-6s7 2 8 6',
  wallet: 'M4 7h15v13H4zM4 7V5l12-2v4M19 11h2v5h-5a2.500 2.500 0 0 1 0-5h3M16 13.500h.5',
  badge: 'M5 6h14v15H5zM10 3h4v5h-4zM12 11.500a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM8.500 18.500c.8-1.300 2-1.800 3.500-1.800s2.700.5 3.500 1.800',
  users: 'M9 5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM2 20c.8-3.5 3.5-5 7-5s6.200 1.500 7 5M16 5.500a3.500 3.500 0 0 1 0 6.500M18 15.500c2 .7 3.300 2.200 4 4.500',
} as const;
export type IconName = keyof typeof PATHS;

/** Decorative by default: put the meaning in text next to it, or in the button's aria-label. */
@Component({
  selector: 'rc-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="path()" /></svg>`,
  styles: `
    :host { display: inline-flex; flex: none; inline-size: 1.4em; block-size: 1.4em; }
    svg { inline-size: 100%; block-size: 100%; fill: none; stroke: currentcolor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  `,
})
export class Icon {
  readonly name = input.required<IconName>();
  protected readonly path = computed(() => PATHS[this.name()]);
}
