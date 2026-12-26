import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { StatusBar, Toasts } from '@rivecore/ui';

@Component({
  selector: 'rc-root',
  imports: [RouterOutlet, StatusBar, Toasts],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<rc-status-bar /><router-outlet /><rc-toasts />`,
})
export class App {}
