import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { LoadState, TableCards, TabPage, TabPages } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { PlatformApi } from './platform-api';

/** Is the machinery well: work in the background, what waits, room, versions, deleted clinics. */
@Component({
  selector: 'rc-operations-page',
  imports: [DatePipe, LoadState, TableCards, TabPage, TabPages, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rc-page-head"><h1 class="rc-page-title">{{ 'platform.ops.title' | t }}</h1><button type="button" class="rc-btn" (click)="data.reload()">{{ 'platform.ops.again' | t }}</button></div>
    <rc-load-state [of]="data" />
    @if (data.hasValue()) {
      @let d = data.value();
      <rc-tabs [label]="'platform.ops.parts' | t">
        <rc-tab-page key="now" [label]="'platform.ops.now' | t">
        <section class="rc-card rc-stack"><h2>{{ 'platform.ops.waiting' | t }}</h2><dl class="rc-facts">
          <div><dt>{{ 'platform.ops.events' | t }}</dt><dd>{{ d.waiting.events }}</dd></div><div><dt>{{ 'platform.ops.emails' | t }}</dt><dd>{{ d.waiting.emails }}</dd></div><div><dt>{{ 'platform.ops.retries' | t }}</dt><dd>{{ d.waiting.retries }}</dd></div>
          <div><dt>{{ 'platform.ops.failedEmails' | t }}</dt><dd>{{ d.waiting.failedEmails }}</dd></div><div><dt>{{ 'platform.ops.copies' | t }}</dt><dd>{{ d.waiting.copies }}</dd></div></dl></section>
        <section class="rc-card rc-stack"><h2>{{ 'platform.ops.room' | t }}</h2><dl class="rc-facts">
          <div><dt>{{ 'platform.ops.database' | t }}</dt><dd>{{ mb(d.storage.database) }}</dd></div><div><dt>{{ 'platform.ops.files' | t: { n: d.storage.fileCount } }}</dt><dd>{{ mb(d.storage.files) }}</dd></div><div><dt>{{ 'platform.ops.unused' | t }}</dt><dd>{{ d.storage.unused }}</dd></div><div><dt>{{ 'platform.ops.archives' | t }}</dt><dd>{{ mb(d.storage.copies) }}</dd></div></dl></section>
        <h2>{{ 'platform.ops.jobs' | t }}</h2>
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.ops.jobs' | t"><table class="rc-table"><thead><tr><th scope="col">{{ 'platform.ops.job' | t }}</th><th scope="col">{{ 'platform.clinics.status' | t }}</th><th scope="col">{{ 'platform.ops.okAt' | t }}</th><th scope="col">{{ 'platform.ops.failedAt' | t }}</th></tr></thead>
          <tbody>@for (j of d.jobs; track j.name) {<tr><th scope="row">{{ j.name }}</th><td>@if (j.failures) {<span class="rc-badge rc-badge-danger">{{ 'platform.ops.failing' | t: { n: j.failures } }}</span>} @else {<span class="rc-badge rc-badge-success">{{ 'platform.ops.fine' | t }}</span>}</td><td>{{ j.okAt | date: 'd MMM y, HH:mm' }}</td><td>{{ j.failedAt | date: 'd MMM y, HH:mm' }} @if (j.error) {<span class="rc-muted">{{ j.error }}</span>}</td></tr>}
          @empty {<tr><td colspan="4">{{ 'platform.ops.noJobs' | t }}</td></tr>}</tbody></table></div>
        </rc-tab-page>
        <rc-tab-page key="deleted" [label]="'platform.ops.deleted' | t">
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.ops.deleted' | t"><table class="rc-table"><thead><tr><th scope="col">{{ 'platform.audit.when' | t }}</th><th scope="col">{{ 'platform.audit.clinic' | t }}</th><th scope="col">{{ 'platform.audit.who' | t }}</th><th scope="col">{{ 'platform.audit.reason' | t }}</th></tr></thead>
          <tbody>@for (x of d.deletions; track x.id) {<tr><td>{{ x.deletedAt | date: 'd MMM y, HH:mm' }}</td><th scope="row">{{ x.name }} @if (x.demo) {<span class="rc-badge">{{ 'platform.demo' | t }}</span>}</th><td>{{ x.admin ?? ('platform.ops.itself' | t) }}</td><td>{{ x.reason }}</td></tr>} @empty {<tr><td colspan="4">{{ 'platform.ops.noneDeleted' | t }}</td></tr>}</tbody></table></div>
        </rc-tab-page>
        <rc-tab-page key="versions" [label]="'platform.ops.versions' | t">
        @if (d.lastRun; as r) {<p>{{ (r.failed ? 'platform.ops.runFailed' : 'platform.ops.run') | t: { date: (r.at | date: 'd MMM y, HH:mm') ?? '' } }}</p>}
        <div class="rc-table-wrap" tabindex="0" role="region" [attr.aria-label]="'platform.ops.versions' | t"><table class="rc-table rc-table-compact"><thead><tr><th scope="col">{{ 'platform.ops.version' | t }}</th><th scope="col">{{ 'platform.ops.change' | t }}</th><th scope="col">{{ 'platform.ops.applied' | t }}</th></tr></thead>
          <tbody>@for (m of d.migrations; track m.version) {<tr><th scope="row">{{ m.version }}</th><td>{{ m.name }}</td><td>{{ m.appliedAt | date: 'd MMM y, HH:mm' }}</td></tr>}</tbody></table></div>
        </rc-tab-page>
      </rc-tabs>
    }
  `,
  styles: `dl { margin: 0; }`,
})
export default class OperationsPage {
  private readonly api = inject(PlatformApi);
  protected readonly data = resource({ loader: () => this.api.operations() });
  protected mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;
}
