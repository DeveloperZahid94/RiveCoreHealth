import { ChangeDetectionStrategy, Component, DOCUMENT, effect, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { Alert, Avatar, Combobox, Dialog, EmptyState, Field, Icon, InputDirective, type Message, Messages, Pager, type Period, Reveal, Stars, Stat, TableCards, TabPage, TabPages, ToothChart, type ToothMark, WeekHours, Welcome } from '@rivecore/ui';
import { listPages, ToastService } from '@rivecore/web-core';
import { SiteWords, siteWordsForm } from '@rivecore/web-site';

/**
 * Component gallery: every shared component in every state (docs 7.13). Development only,
 * so its sample text is not in the language files. All names are invented (rule Q-10).
 */
@Component({
  selector: 'rc-gallery-page',
  imports: [Alert, Avatar, Combobox, Dialog, EmptyState, Field, Icon, InputDirective, Messages, Pager, ReactiveFormsModule, Reveal, SiteWords, Stars, Stat, TableCards, TabPage, TabPages, ToothChart, WeekHours, Welcome],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './gallery.page.html',
  styles: `
    main { max-inline-size: 1100px; margin-inline: auto; padding: var(--rc-space-6) var(--rc-space-4); display: grid; gap: var(--rc-space-8); }
    section { display: grid; gap: var(--rc-space-3); min-inline-size: 0; }
    h1 { font-size: var(--rc-text-xl); } h2 { font-size: var(--rc-text-lg); }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-3); }
    .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: var(--rc-space-4); }
  `,
})
export default class GalleryPage {
  protected readonly toasts = inject(ToastService);
  protected readonly themes = ['teal', 'indigo', 'forest'];
  protected readonly kinds = ['danger', 'warning', 'success', 'info'] as const;
  protected readonly talk: Message[] = [{ id: '1', by: 'Anna Sample', ours: false, body: 'The label printer prints two labels.', at: '2026-01-05T09:00:00Z' }, { id: '2', by: 'Sam Helper', ours: true, note: true, body: 'Same as last week.', at: '2026-01-05T09:20:00Z' }, { id: '3', by: 'Sam Helper', ours: true, body: 'Please choose "1 copy" in the print window.', at: '2026-01-05T09:30:00Z' }];
  protected readonly theme = signal('teal');
  protected readonly dark = signal(false);
  protected readonly rooms = [{ id: '1', name: 'Room 1' }, { id: '2', name: 'Chair 2' }];
  protected readonly points = [{ icon: 'calendar', text: 'Appointments' }, { icon: 'file', text: 'Records' }] as const;
  protected readonly words = siteWordsForm();
  protected readonly week = new FormControl<Period[]>([
    { weekday: 1, from: '09:00', to: '13:00', roomId: '1' }, { weekday: 1, from: '14:00', to: '18:00' }, { weekday: 3, from: '09:00', to: '13:00' }, { weekday: 3, from: '12:00', to: '15:00' },
  ]);
  protected readonly teeth = signal<readonly number[]>([16]);
  protected tapTooth = (t: number) => this.teeth.update((all) => (all.includes(t) ? all.filter((x) => x !== t) : [...all, t]));
  protected readonly toothWords = (tooth: number) => `tooth ${tooth}`;
  /** Every symbol, in every layer. */
  protected readonly toothMarks = new Map<number, ToothMark[]>((['there', 'planned', 'today'] as const).flatMap((layer, i) =>
    [['surface', 'dots'], ['surface', 'fill'], ['surface', 'line'], ['root', 'line'], ['root', 'circle'], ['crown', 'ring'], ['crown', 'line'], ['presence', 'cross'], ['presence', 'screw'], ['presence', 'bridge'], ['presence', 'up'], ['presence', 'lock'], ['fracture', 'bolt'], ['mobility', 'wave'], ['presence', 'check'], ['other', 'other']]
      .map(([slot, symbol], n): [number, ToothMark[]] => [[[18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28], [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38], [55, 54, 53, 52, 51, 61, 62, 63, 64, 65, 85, 84, 83, 82, 81, 71]][i][n], [{ slot, symbol, surfaces: ['M', 'O'], layer, finding: symbol === 'dots', label: `${symbol}, ${layer}` }]])));
  protected readonly pages = listPages(() => Array.from({ length: 260 }, (_, i) => i + 1));
  /** A list that is too long to count. */
  protected readonly uncounted = { ...this.pages, total: signal(null) };
  protected readonly lastResult = signal('');
  protected readonly findFruit = async (text: string) => ['Apple', 'Apricot', 'Banana', 'Cherry'].filter((f) => f.toLowerCase().includes(text.toLowerCase())).map((label) => ({ label, value: label }));
  protected readonly asTyped = (text: string) => `Use "${text}" as typed`;

  constructor() {
    const root = inject(DOCUMENT).documentElement;
    effect((onCleanup) => {
      root.dataset['theme'] = this.theme();
      root.dataset['mode'] = this.dark() ? 'dark' : 'light';
      onCleanup(() => {
        delete root.dataset['theme'];
        delete root.dataset['mode'];
      });
    });
  }
}
