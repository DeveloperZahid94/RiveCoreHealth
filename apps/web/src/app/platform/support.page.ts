import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslatePipe } from '@rivecore/web-core';
import { SupportList } from './support-list';

@Component({
  selector: 'rc-platform-support-page',
  imports: [SupportList, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<h1 class="rc-page-title">{{ 'platform.support.title' | t }}</h1><p>{{ 'platform.support.text' | t }}</p><rc-support-list />`,
})
export default class PlatformSupportPage {}
