import { ChangeDetectionStrategy, Component, computed, inject, output, resource, signal, viewChild } from '@angular/core';
import { FormBuilder } from '@angular/forms';
import { Alert, Dialog } from '@rivecore/ui';
import { FormState, TranslatePipe } from '@rivecore/web-core';
import { AdministrationApi } from '../administration-api';
import { injectSaved } from '../forms';

/** Services on the list for this kind of clinic that this clinic does not have. It chooses; nothing is added by itself. */
@Component({
  selector: 'rc-pack-news',
  imports: [Alert, Dialog, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (offered().length) {<button type="button" class="rc-btn" (click)="open()">{{ 'staff.pack.open' | t: { n: offered().length } }}</button>}
    <rc-dialog [heading]="'staff.pack.title' | t">
      <div class="rc-stack">
        <p class="rc-muted">{{ 'staff.pack.text' | t }}</p>
        @if (state.summary()) {<rc-alert [requestId]="state.requestId()">{{ state.summary() }}</rc-alert>}
        <div class="list">@for (s of offered(); track s.name) {<label class="rc-check"><input type="checkbox" [checked]="chosen().includes(s.name)" (change)="toggle(s.name)" /><span>{{ s.name }}<br /><span class="rc-muted">{{ s.group }}, {{ 'staff.service.minutes' | t: { n: s.durationMin } }}</span></span></label>}</div>
      </div>
      <button rcDialogActions type="button" class="rc-btn" (click)="dialog().close()">{{ 'staff.cancel' | t }}</button>
      <button rcDialogActions type="button" class="rc-btn rc-btn-primary" [disabled]="!chosen().length || state.busy()" [attr.aria-busy]="state.busy()" (click)="add()">{{ 'staff.pack.add' | t: { n: chosen().length } }}</button>
    </rc-dialog>
  `,
  styles: `.list { display: grid; max-block-size: 50dvh; overflow: auto; }`,
})
export class PackNewsView {
  readonly added = output();
  private readonly api = inject(AdministrationApi);
  private readonly notices = injectSaved();
  private readonly data = resource({ loader: () => this.api.packNews() });
  protected readonly offered = computed(() => (this.data.hasValue() ? this.data.value() : []));
  protected readonly chosen = signal<string[]>([]);
  protected readonly dialog = viewChild.required(Dialog);
  protected readonly state = new FormState(inject(FormBuilder).group({}));

  protected open(): void {
    this.chosen.set([]);
    this.state.reset();
    this.dialog().open();
  }
  protected toggle = (name: string) => this.chosen.update((all) => (all.includes(name) ? all.filter((x) => x !== name) : [...all, name]));
  protected async add(): Promise<void> {
    if (!(await this.state.submit(() => this.api.adopt(this.chosen())))) return;
    this.dialog().close();
    this.notices.saved();
    this.data.reload();
    this.added.emit();
  }
}
