import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslatePipe } from '@rivecore/web-core';

export interface Message { id: string; by: string | null; /** Written by RiveCoreHealth. */ ours: boolean; /** Seen by our team only. */ note?: boolean; body: string; at: string }

/** A conversation between a clinic and our support, oldest first. `side`: whose words stand on the right. */
@Component({
  selector: 'rc-messages',
  imports: [DatePipe, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol>@for (m of messages(); track m.id) {
      <li [class.mine]="m.ours === (side() === 'ours')" [class.note]="m.note"><p class="who"><strong>{{ m.by }}</strong>&ngsp;@if (m.note) {<span class="rc-badge rc-badge-warning">{{ 'app.messages.note' | t }}</span>} @else if (m.ours) {<span class="rc-badge">{{ 'app.messages.support' | t }}</span>}&ngsp;<span>{{ m.at | date: 'd MMM y, HH:mm' }}</span></p><p class="body">{{ m.body }}</p></li>
    }</ol>
  `,
  styles: `
    ol { display: grid; gap: var(--rc-space-3); margin: 0; padding: 0; list-style: none; } p { margin: 0; }
    li { justify-self: start; max-inline-size: min(44rem, 92%); padding: var(--rc-space-3) var(--rc-space-4); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); }
    .mine { justify-self: end; border-color: transparent; background: var(--rc-brand-soft); } .note { border: 1px dashed var(--rc-warning); background: var(--rc-warning-soft); }
    .who { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-1) var(--rc-space-2); margin-block-end: var(--rc-space-1); font-size: var(--rc-text-sm); } .body { white-space: pre-line; overflow-wrap: anywhere; }
  `,
})
export class Messages {
  readonly messages = input.required<readonly Message[]>();
  readonly side = input.required<'ours' | 'theirs'>();
}
