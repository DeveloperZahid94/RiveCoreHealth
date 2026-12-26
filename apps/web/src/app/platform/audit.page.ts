import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslatePipe } from '@rivecore/web-core';
import { AuditTable } from './audit-table';

@Component({
  selector: 'rc-audit-page',
  imports: [AuditTable, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<h1 class="rc-page-title">{{ 'platform.audit.title' | t }}</h1><rc-audit-table />`,
})
export default class AuditPage {}
