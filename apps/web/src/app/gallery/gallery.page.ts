import { ChangeDetectionStrategy, Component, DOCUMENT, effect, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { Alert, Dialog, EmptyState, Field, Icon, InputDirective, type Period, WeekHours } from '@rivecore/ui';
import { ToastService } from '@rivecore/web-core';

/**
 * Component gallery: every shared component in every state (docs 7.13). Development only,
 * so its sample text is not in the language files. All names are invented (rule Q-10).
 */
@Component({
  selector: 'rc-gallery-page',
  imports: [Alert, Dialog, EmptyState, Field, Icon, InputDirective, ReactiveFormsModule, WeekHours],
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
  protected readonly theme = signal('teal');
  protected readonly dark = signal(false);
  protected readonly rooms = [{ id: '1', name: 'Room 1' }, { id: '2', name: 'Chair 2' }];
  protected readonly week = new FormControl<Period[]>([
    { weekday: 1, from: '09:00', to: '13:00', roomId: '1' }, { weekday: 1, from: '14:00', to: '18:00' }, { weekday: 3, from: '09:00', to: '13:00' }, { weekday: 3, from: '12:00', to: '15:00' },
  ]);
  protected readonly lastResult = signal('');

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
