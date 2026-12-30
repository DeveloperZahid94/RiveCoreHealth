import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';

export interface StepView { key: string; label: string; /** The clinic's own words. */ own?: boolean; /** What was chosen in it. */ value?: string; /** Everything before it is answered. */ open: boolean }

/** The way through the booking: a line that fills, and the steps that can be opened again. */
@Component({
  selector: 'rc-book-steps',
  imports: [Icon, NgTemplateOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol [attr.aria-label]="'portal.step.all' | t">
      @for (s of steps(); track s.key; let i = $index) {
        <li [class.done]="i < at()" [class.now]="i === at()" [attr.aria-current]="i === at() ? 'step' : null">
          @if (s.open && i !== at()) {<button type="button" (click)="opened.emit(s.key)"><ng-container [ngTemplateOutlet]="inside" [ngTemplateOutletContext]="{ s, i }" /></button>}
          @else {<div><ng-container [ngTemplateOutlet]="inside" [ngTemplateOutletContext]="{ s, i }" /></div>}
        </li>
      }
    </ol>
    <ng-template #inside let-s="s" let-i="i"><span class="dot" aria-hidden="true">@if (i < at()) {<rc-icon name="check" />} @else {{{ i + 1 }}}</span><span class="label">{{ s.own ? s.label : (s.label | t) }}</span>@if (s.value) {<span class="value">{{ s.value }}</span>}</ng-template>
  `,
  styles: `
    ol { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); margin: 0; padding: 0; list-style: none; }
    li { position: relative; }
    li + li::before, li + li::after { content: ''; position: absolute; inset-block-start: 1.375rem; inset-inline: calc(-50% + 1.375rem) calc(50% + 1.375rem); block-size: 3px; border-radius: var(--rc-radius-pill); background: var(--rc-border-strong); }
    li + li::after { background: var(--rc-brand); transform: scaleX(0); transform-origin: left; transition: transform 0.4s var(--rc-ease); } li + li:is(.done, .now)::after { transform: none; }
    :is(button, div) { display: grid; justify-items: center; align-content: start; gap: 2px; box-sizing: border-box; inline-size: 100%; min-block-size: var(--rc-target); padding: 6px 2px; border: 0; border-radius: var(--rc-radius); background: none; color: var(--rc-text-muted); font: inherit; text-align: center; }
    button { cursor: pointer; } button:hover .label { text-decoration: underline; text-underline-offset: 3px; }
    .dot { display: grid; place-items: center; box-sizing: border-box; inline-size: 2rem; block-size: 2rem; border: 2px solid var(--rc-border-strong); border-radius: 50%; background: var(--rc-surface-raised); font-size: var(--rc-text-sm); font-weight: 700; transition: background-color 0.35s var(--rc-ease); }
    .done .dot, .now .dot { border-color: var(--rc-brand); background: var(--rc-brand); color: var(--rc-text-on-brand); }
    .now .dot { box-shadow: 0 0 0 4px var(--rc-brand-soft); }
    .label { font-size: var(--rc-text-sm); font-weight: 600; } .now .label { color: var(--rc-text); }
    .value { overflow: hidden; max-inline-size: 100%; font-size: var(--rc-text-xs); text-overflow: ellipsis; white-space: nowrap; }
    @media (max-width: 600px) { .label { font-size: var(--rc-text-xs); } .value { display: none; } }
  `,
})
export class BookSteps {
  readonly steps = input.required<StepView[]>();
  /** Which one is open, from 0. */
  readonly at = input.required<number>();
  readonly opened = output<string>();
}
