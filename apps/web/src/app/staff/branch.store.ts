import { computed, inject, Injectable, resource, signal } from '@angular/core';
import { ClinicApi } from './clinic-api';

const KEY = 'rc-branch';

/** The branch this computer works in. Remembered on the device: reception does not move. */
@Injectable({ providedIn: 'root' })
export class BranchStore {
  private readonly api = inject(ClinicApi);
  private readonly chosen = signal(localStorage.getItem(KEY));
  readonly branches = resource({ loader: () => this.api.branches() });
  readonly all = computed(() => (this.branches.hasValue() ? this.branches.value() : []));
  readonly branch = computed(() => this.all().find((b) => b.id === this.chosen()) ?? this.all()[0]);
  readonly id = computed(() => this.branch()?.id);
  readonly name = computed(() => this.all().find((b) => b.id === this.id())?.name);

  choose(id: string): void {
    localStorage.setItem(KEY, id);
    this.chosen.set(id);
  }
}
