import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, input, type OnInit, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PatientLine } from '@rivecore/contracts';
import { Alert, Avatar, Field, Icon, InputDirective } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { PatientApi } from '../patient-api';
import { AgePipe, PATIENT_STATUS_LABEL, SEX_LABEL } from './patient-text';

/** Finds a patient while typing. Opens the record, or with `pick` hands the patient to the page. */
@Component({
  selector: 'rc-patient-finder',
  imports: [AgePipe, Alert, Avatar, DatePipe, Field, Icon, InputDirective, NgTemplateOutlet, RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <rc-field [label]="'staff.finder.label' | t" [hint]="'staff.finder.hint' | t">
      <input rcInput type="search" maxlength="100" autocomplete="off" spellcheck="false" [value]="text()" (input)="type($any($event.target).value)" />
    </rc-field>
    @if (problem()) {<rc-alert>{{ problem() }}</rc-alert>}
    <p class="rc-muted" role="status">
      @if (found(); as list) {
        @if (!list.length) {{{ (searched() ? 'staff.finder.none' : 'staff.finder.empty') | t }}}
        @else if (!searched()) {{{ 'staff.finder.newest' | t }}}
        @else if (list.length === 25) {{{ 'staff.finder.many' | t }}}
        @else {{{ 'staff.finder.count' | t: { n: list.length } }}}
      }
    </p>
    @if (found()?.length) {
      <ul>
        @for (p of found(); track p.id) {
          <li>
            @if (pick()) {<button type="button" (click)="picked.emit(p)"><ng-container [ngTemplateOutlet]="line" [ngTemplateOutletContext]="{ $implicit: p }" /></button>}
            @else {<a [routerLink]="['/patients', p.id]" (click)="picked.emit(p)"><ng-container [ngTemplateOutlet]="line" [ngTemplateOutletContext]="{ $implicit: p }" /></a>}
          </li>
        }
      </ul>
    }
    <ng-template #line let-p>
      <rc-avatar [name]="p.fullName" /><strong class="name">{{ p.fullName }}</strong>
      <span class="rc-muted">{{ p.mrn }}</span>
      @if (p.restricted) {<span class="rc-badge"><rc-icon name="lock" />{{ 'staff.patient.restricted' | t }}</span>}
      @else {<span class="rc-muted">{{ sexLabel[$any(p.sex)] | t }}, {{ p.birthDate | age: p.birthEstimated }} ({{ p.birthDate | date: (p.birthEstimated ? 'y' : 'd MMM y') }})</span><span class="rc-muted phone">{{ p.phone }}</span>}
      @if (p.status !== 'active') {<span class="rc-badge">{{ statusLabel[$any(p.status)] | t }}</span>}
    </ng-template>
  `,
  styles: `
    ul { display: grid; margin: 0; padding: 0; overflow: hidden; border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); list-style: none; }
    li + li { border-block-start: 1px solid var(--rc-border); }
    a, button { display: flex; flex-wrap: wrap; align-items: center; gap: var(--rc-space-1) var(--rc-space-4); inline-size: 100%; min-block-size: 3.5rem; padding: var(--rc-space-2) var(--rc-space-4); border: 0; background: none; color: inherit; font: inherit; text-align: start; text-decoration: none; cursor: pointer; }
    .name { flex: 0 1 14rem; } .phone { margin-inline-start: auto; }
    @media (max-width: 600px) { a, button { position: relative; padding-inline-start: 4rem; column-gap: var(--rc-space-3); } rc-avatar { position: absolute; inset-inline-start: var(--rc-space-4); } .name { flex: 0 1 auto; } .phone { margin: 0; } }
    a:hover, button:hover { background: var(--rc-surface); }
    a:focus-visible, button:focus-visible { outline-offset: -3px; }
    p { min-block-size: 1.5em; }
  `,
})
export class PatientFinder implements OnInit {
  /** Hand the patient over instead of opening the record. */
  readonly pick = input(false);
  /** Shown before anything is typed: the newest patients, or nothing. */
  readonly newest = input(false);
  readonly picked = output<PatientLine>();
  protected readonly sexLabel: Record<string, string> = SEX_LABEL;
  protected readonly statusLabel: Record<string, string> = PATIENT_STATUS_LABEL;
  protected readonly text = signal('');
  protected readonly searched = signal('');
  protected readonly found = signal<PatientLine[] | null>(null);
  protected readonly problem = signal('');
  private readonly api = inject(PatientApi);
  private timer = 0;
  private latest = 0;

  ngOnInit(): void {
    this.reset();
  }
  reset(): void {
    clearTimeout(this.timer);
    this.text.set('');
    void this.search();
  }
  protected type(text: string): void {
    this.text.set(text);
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.search(), 200);
  }
  private async search(): Promise<void> {
    const text = this.text().trim(), mine = ++this.latest;
    if (!text && !this.newest()) return void (this.found.set(null), this.searched.set(''), this.problem.set(''));
    try {
      const list = await this.api.search(text);
      if (mine !== this.latest) return; // a later search is on its way
      this.found.set(list);
      this.searched.set(text);
      this.problem.set('');
    } catch (e) {
      if (mine === this.latest) this.problem.set((e as Error).message);
    }
  }
}
