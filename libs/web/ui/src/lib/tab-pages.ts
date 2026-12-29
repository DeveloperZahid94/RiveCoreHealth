import { ChangeDetectionStrategy, Component, computed, contentChildren, type ElementRef, inject, input, viewChildren } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';

/** One part of a page, inside `<rc-tabs>`. It stays there while another is shown, so nothing typed is lost. */
@Component({
  selector: 'rc-tab-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack', '[attr.role]': "alone() ? null : 'tabpanel'", '[id]': "'tab-' + key()", '[attr.aria-labelledby]': "alone() ? null : 'tab-of-' + key()", '[hidden]': '!shown()' },
  template: '<ng-content />',
  styles: ':host[hidden] { display: none; }',
})
export class TabPage {
  /** In the address, as ?tab=…: Back, Reload and a bookmark keep it. */
  readonly key = input.required<string>();
  readonly label = input.required<string>();
  /** Shown beside the name when it is more than 0: how much waits there. */
  readonly count = input(0);
  private readonly tabs = inject(TabPages);
  /** One part only, because the role or plan leaves the others out: then there is nothing to choose. */
  protected readonly alone = computed(() => this.tabs.pages().length < 2);
  protected readonly shown = computed(() => this.tabs.current() === this.key());
}

/** The parts of a long page, one at a time (docs 7.8). Links between pages of a section are `.rc-tabs` or `<rc-section>`. */
@Component({
  selector: 'rc-tabs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (pages().length > 1) {<div class="rc-tablist" role="tablist" [attr.aria-label]="label()">
      @for (p of pages(); track p.key()) {
        <button #tab type="button" role="tab" [id]="'tab-of-' + p.key()" [attr.aria-controls]="'tab-' + p.key()" [attr.aria-selected]="p.key() === current()" [tabindex]="p.key() === current() ? 0 : -1"
                (click)="show(p.key())" (keydown)="move($event, $index)">{{ p.label() }}@if (p.count()) {<span class="rc-badge">{{ p.count() }}</span>}</button>
      }
    </div>}
    <ng-content />
  `,
  styles: ':host { display: block; min-inline-size: 0; }',
})
export class TabPages {
  readonly label = input.required<string>();
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly pages = contentChildren(TabPage);
  private readonly buttons = viewChildren<ElementRef<HTMLButtonElement>>('tab');
  private readonly asked = toSignal(this.route.queryParamMap);
  readonly current = computed(() => {
    const keys = this.pages().map((p) => p.key()), asked = this.asked()?.get('tab');
    return asked && keys.includes(asked) ? asked : keys[0];
  });

  protected show(key: string): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: key === this.pages()[0]?.key() ? null : key }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  /** Arrow keys, Home and End, as in every row of tabs. */
  protected move(e: KeyboardEvent, at: number): void {
    const all = this.pages(), step = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const to = (step + all.length) % all.length;
    this.show(all[to].key());
    this.buttons()[to].nativeElement.focus();
  }
}
