import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslatePipe } from '@rivecore/web-core';
import { BranchStore } from './branch.store';

/** Only there when the person works in more than one branch. */
@Component({
  selector: 'rc-branch-picker',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.all().length > 1) {
      <select class="rc-input" [attr.aria-label]="'staff.branch' | t" (change)="store.choose($any($event.target).value)">
        @for (b of store.all(); track b.id) {<option [value]="b.id" [selected]="b.id === store.id()">{{ b.name }}</option>}
      </select>
    }
  `,
  styles: `:host:empty { display: none; } select { inline-size: auto; max-inline-size: 16rem; }`,
})
export class BranchPicker {
  protected readonly store = inject(BranchStore);
}
