import { ChangeDetectionStrategy, Component, computed, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@rivecore/web-core';
import { AdministrationApi } from './administration-api';
import { BranchStore } from './branch.store';
import { ClinicStore } from './clinic.store';
import { onLiveChange } from './live';
import { PortalDeskApi } from './portal-api';

/** On the Today page: what waits for an answer or a call. Not there when nothing does. */
@Component({
  selector: 'rc-todo-list',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (rows().length) {
      <section class="rc-card rc-stack" aria-labelledby="t-todo"><h2 id="t-todo">{{ 'staff.today.todo' | t }}</h2>
        <ul>@for (x of rows(); track x.link) {<li><span>{{ x.text | t: { n: x.n } }}</span><a class="rc-btn" [routerLink]="x.link">{{ x.open | t }}</a></li>}</ul></section>
    }
  `,
  styles: `
    ul { margin: 0; padding: 0; list-style: none; }
    li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--rc-space-2) var(--rc-space-4); padding-block: var(--rc-space-2); } li + li { border-block-start: 1px solid var(--rc-border); }
    span { flex: 1 1 10rem; }
  `,
})
export class TodoList {
  readonly remind = input(0);
  readonly recalls = input(0);
  private readonly branch = inject(BranchStore);
  private readonly store = inject(ClinicStore);
  private readonly api = inject(PortalDeskApi);
  private readonly administration = inject(AdministrationApi);
  private readonly reviews = resource({ params: () => (this.store.managesClinic() && this.store.has('portal') ? true : undefined), loader: () => this.administration.reviews('waiting', 0) });
  private readonly inbox = resource({ params: () => (this.store.online() ? this.branch.id() : undefined), loader: ({ params }) => this.api.inbox(params) });
  protected readonly rows = computed(() => {
    const box = this.inbox.hasValue() ? this.inbox.value() : undefined;
    return [
      { text: 'staff.today.online', n: box ? box.requests.length + box.people.length : 0, open: 'staff.today.openOnline', link: '/appointments/online' },
      { text: 'staff.today.reviews', n: this.reviews.hasValue() ? this.reviews.value().waiting : 0, open: 'staff.today.openReviews', link: '/settings/reviews' },
      { text: 'staff.today.toRemind', n: this.remind(), open: 'staff.today.openReminders', link: '/appointments/reminders' },
      { text: 'staff.today.recalls', n: this.recalls(), open: 'staff.today.openRecalls', link: '/appointments/recalls' },
    ].filter((x) => x.n);
  });
  constructor() {
    onLiveChange(this.branch.id, ['portal.changed'], () => this.inbox.reload());
    onLiveChange(this.branch.id, ['review.changed'], () => this.reviews.reload());
  }
}
