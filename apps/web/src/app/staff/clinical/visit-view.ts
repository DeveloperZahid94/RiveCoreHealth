import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Encounter } from '@rivecore/contracts';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { AnswerPipe, isEmpty, LETTER_LABEL, RX_STATUS, vitalsRead } from './clinical-text';
import { RxLines } from './rx-lines';

/** A visit to read: signed, written by somebody else, beside today's, or on paper. Only what was filled in. */
@Component({
  selector: 'rc-visit-view',
  imports: [AnswerPipe, DayPipe, RxLines, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'rc-stack' },
  template: `
    @let v = visit();
    <p class="rc-muted">{{ v.visit.day | day }}, {{ v.visit.time }} · {{ v.head.practitioner }} · {{ v.head.branch }}
      @if (v.enteredLater) {<br />{{ 'staff.consult.enteredLater' | t: { when: (v.entered.day | day) + ', ' + v.entered.time } }}}</p>
    @if (v.reason) {<p>{{ 'staff.prepare.reason' | t }}: {{ v.reason }}</p>}
    @for (m of v.vitals; track m.id) {
      <section><h3>{{ 'staff.vitals.title' | t }} <small class="rc-muted">{{ m.measured.time }}, {{ m.by }}</small></h3>
        <dl class="rc-facts">@for (x of read(m); track x.label) {<div><dt>{{ x.label | t }}</dt><dd>{{ x.value }}</dd></div>}</dl></section>
    }
    @for (s of sections(); track $index) {
      <section><h3>{{ s.title }}</h3><dl>@for (f of s.fields; track f.key) {<dt>{{ f.label }}</dt><dd>{{ v.answers[f.key] | answer: f }}</dd>}</dl></section>
    }
    @if (v.diagnoses.length) {<section><h3>{{ 'staff.consult.diagnoses' | t }}</h3><ul>@for (d of v.diagnoses; track $index) {<li>{{ d.name }}@if (d.icd10) {&ngsp;<span class="rc-muted">({{ d.icd10 }})</span>}</li>}</ul></section>}
    @if (v.procedures.length) {<section><h3>{{ 'staff.consult.procedures' | t }}</h3><ul>@for (p of v.procedures; track $index) {<li>{{ p.service }}@if (p.toothText) {, {{ p.toothText }}}@if (p.quantity > 1) { × {{ p.quantity }}}@if (p.note) {<br /><span class="rc-muted">{{ p.note }}</span>}</li>}</ul></section>}
    @for (r of issued(); track r.id) {
      <section><h3>{{ 'staff.rx.numbered' | t: { n: r.number ?? '' } }} <small class="rc-muted">{{ status[r.status].label | t }}</small></h3><rc-rx-lines [lines]="r.items" />@if (r.cancelReason) {<p>{{ 'staff.rx.cancelledFor' | t: { reason: r.cancelReason } }}</p>}</section>
    }
    @if (v.letters.length) {<section><h3>{{ 'staff.letter.title' | t }}</h3><ul>@for (l of v.letters; track l.id) {<li>{{ letter[l.kind] | t }}, {{ l.day | day }}</li>}</ul></section>}
    @for (a of v.addenda; track a.id) {<section class="addendum"><h3>{{ 'staff.consult.addendum' | t }} <small class="rc-muted">{{ a.at.day | day }}, {{ a.at.time }}, {{ a.by }}</small></h3><p class="text">{{ a.body }}</p></section>}
    @if (v.signed; as s) {<p class="rc-muted">{{ 'staff.consult.signedBy' | t: { name: v.signedBy ?? '', when: (s.day | day) + ', ' + s.time } }}</p>}
  `,
  styles: `
    section { display: grid; gap: var(--rc-space-2); break-inside: avoid-page; }
    h3 { font-size: var(--rc-text-md); } small { font-size: var(--rc-text-xs); font-weight: 400; }
    dl, ul { margin: 0; } ul { padding-inline-start: var(--rc-space-6); }
    dl:not(.rc-facts) dt { color: var(--rc-text-muted); font-size: var(--rc-text-xs); } dl:not(.rc-facts) dd { margin: 0 0 var(--rc-space-2); }
    dd, .text, li { overflow-wrap: anywhere; white-space: pre-line; }
    .addendum { padding-inline-start: var(--rc-space-3); border-inline-start: 3px solid var(--rc-border-strong); }
  `,
})
export class VisitView {
  readonly visit = input.required<Encounter>();
  protected readonly read = vitalsRead;
  protected readonly status = RX_STATUS;
  protected readonly letter = LETTER_LABEL;
  protected readonly issued = computed(() => this.visit().prescriptions.filter((r) => r.status !== 'draft'));
  protected readonly sections = computed(() => {
    const { template, answers } = this.visit();
    return (template?.definition.sections ?? []).map((s) => ({ ...s, fields: s.fields.filter((f) => !isEmpty(answers[f.key])) })).filter((s) => s.fields.length);
  });
}
