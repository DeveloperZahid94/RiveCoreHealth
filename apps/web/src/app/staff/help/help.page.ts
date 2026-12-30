import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { I18n, TranslatePipe } from '@rivecore/web-core';
import { ClinicStore } from '../clinic.store';
import { ShortcutList } from '../shortcuts';
import en from './en.json';

interface Topic { id: string; title: string; lines: string[]; show?: (s: ClinicStore) => boolean }
/** Short answers to "how do I", in the order of a day. Only what this person can use is shown. */
const TOPICS: Topic[] = [
  { id: 'today', title: 'staff.help.today', lines: ['staff.help.today1', 'staff.help.today2', 'staff.help.today3'] },
  { id: 'appointments', title: 'staff.help.appointments', lines: ['staff.help.appointments1', 'staff.help.appointments2', 'staff.help.appointments3', 'staff.help.appointments4', 'staff.help.appointments5', 'staff.help.appointments6'], show: (s) => s.schedules() },
  { id: 'patients', title: 'staff.help.patients', lines: ['staff.help.patients1', 'staff.help.patients2', 'staff.help.patients3', 'staff.help.patients4'], show: (s) => s.can('patient.view') },
  { id: 'visits', title: 'staff.help.visits', lines: ['staff.help.visits1', 'staff.help.visits2', 'staff.help.visits3', 'staff.help.visits4'], show: (s) => s.has('emr') && s.can('emr.view') },
  { id: 'dental', title: 'staff.help.dental', lines: ['staff.help.dental1', 'staff.help.dental2', 'staff.help.dental3'], show: (s) => s.charts() },
  { id: 'billing', title: 'staff.help.billing', lines: ['staff.help.billing1', 'staff.help.billing2', 'staff.help.billing3', 'staff.help.billing4'], show: (s) => s.bills() },
  { id: 'pharmacy', title: 'staff.help.pharmacy', lines: ['staff.help.pharmacy1', 'staff.help.pharmacy2', 'staff.help.pharmacy3'], show: (s) => s.dispenses() },
  { id: 'stock', title: 'staff.help.stock', lines: ['staff.help.stock1', 'staff.help.stock2', 'staff.help.stock3', 'staff.help.stock4'], show: (s) => s.stocks() },
  { id: 'expenses', title: 'staff.nav.expenses', lines: ['staff.help.expenses1', 'staff.help.expenses2', 'staff.help.expenses3'], show: (s) => s.spends() },
  { id: 'time', title: 'staff.nav.my', lines: ['staff.help.time1', 'staff.help.time2', 'staff.help.time3'], show: (s) => s.has('attendance') },
  { id: 'team', title: 'staff.nav.team', lines: ['staff.help.team1', 'staff.help.team2', 'staff.help.team3', 'staff.help.team4'], show: (s) => s.leads() || s.paysPeople() },
  { id: 'reports', title: 'staff.help.reports', lines: ['staff.help.reports1', 'staff.help.reports2'], show: (s) => s.reports() },
  { id: 'portal', title: 'staff.help.portal', lines: ['staff.help.portal1', 'staff.help.portal2', 'staff.help.portal3'], show: (s) => s.has('portal') },
  { id: 'settings', title: 'staff.help.settings', lines: ['staff.help.settings1', 'staff.help.settings2', 'staff.help.settings3', 'staff.help.settings4'], show: (s) => s.managesClinic() },
  { id: 'safety', title: 'staff.help.safety', lines: ['staff.help.safety1', 'staff.help.safety2', 'staff.help.safety3', 'staff.help.safety4'] },
];

@Component({
  selector: 'rc-help-page',
  imports: [RouterLink, ShortcutList, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    <h1 class="rc-page-title">{{ 'staff.nav.help' | t }}</h1>
    <p>{{ 'staff.help.text' | t }} <a routerLink="/tickets">{{ 'staff.help.ask' | t }}</a></p>
    @for (topic of topics(); track topic.id) {
      <details class="rc-card" [open]="topic.id === at()"><summary><h2>{{ topic.title | t }}</h2></summary>
        <ul>@for (line of topic.lines; track line) {<li>{{ line | t }}</li>}</ul></details>
    }
    <section class="rc-card rc-stack" aria-labelledby="help-keys"><h2 id="help-keys">{{ 'staff.keys.title' | t }}</h2><rc-shortcut-list /></section>
  `,
  styles: `
    summary { display: flex; align-items: center; min-block-size: var(--rc-target); cursor: pointer; }
    summary::before { content: '+'; inline-size: 1.5rem; font-size: var(--rc-text-lg); font-weight: 600; }
    [open] summary::before { content: '\\2212'; }
    summary h2 { margin: 0; }
    details.rc-card { padding-block: var(--rc-space-2); }
    ul { display: grid; gap: var(--rc-space-2); max-inline-size: 70ch; padding-inline-start: 2.6rem; }
  `,
})
export default class HelpPage {
  private readonly store = inject(ClinicStore);
  protected readonly at = toSignal(inject(ActivatedRoute).fragment);
  protected readonly topics = computed(() => TOPICS.filter((t) => !t.show || t.show(this.store)));
  constructor() {
    inject(I18n).add(en);
  }
}
