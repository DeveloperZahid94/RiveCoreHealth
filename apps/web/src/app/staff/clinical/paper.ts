import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { PrintHead } from '@rivecore/contracts';
import { TranslatePipe } from '@rivecore/web-core';
import { AgePipe, SEX_LABEL } from '../patients/patient-text';
import { PrivateImage } from '../private-image';

type Person = { fullName: string; mrn: string; sex: keyof typeof SEX_LABEL; birthDate: string; birthEstimated: boolean };

/** A printable document: what is on the screen is what comes out of the printer (docs 7.8). */
@Component({
  selector: 'rc-paper',
  imports: [AgePipe, DatePipe, PrivateImage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let h = head(); @let p = patient();
    <div class="screen rc-row"><ng-content select="[rcPaperActions]" /><button type="button" class="rc-btn rc-btn-primary" (click)="print()">{{ 'staff.paper.print' | t }}</button></div>
    <article>
      <header>@if (h.hasLogo) {<rc-private-image class="logo" path="logo" empty="building" />}
        <div><strong>{{ h.legalName ?? h.clinic }}</strong><br />{{ h.branch }}@if (h.address) {<br /><span class="address">{{ h.address }}</span>}@if (h.phone) {<br />{{ h.phone }}}</div></header>
      <h1>{{ heading() }}</h1>
      <p class="patient"><strong>{{ p.fullName }}</strong> · {{ p.mrn }}<br />{{ sex[p.sex] | t }}, {{ p.birthDate | age: p.birthEstimated }}@if (!p.birthEstimated) { ({{ p.birthDate | date: 'd MMM y' }})}</p>
      <ng-content />
      @if (signed()) {
        <footer>@if (h.hasSignature) {<rc-private-image class="signature" [path]="'practitioners/' + h.practitionerId + '/signature'" empty="user" />} @else {<span class="line"></span>}
          <p><strong>{{ h.practitioner }}</strong>@if (h.registrationNo) {<br />{{ 'staff.paper.registration' | t: { n: h.registrationNo } }}}</p></footer>
      }
    </article>
  `,
  styles: `
    :host { display: block; } .screen { margin-block-end: var(--rc-space-4); }
    article { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--rc-space-4); max-inline-size: 48rem; padding: var(--rc-space-8); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); }
    header { display: flex; align-items: center; gap: var(--rc-space-4); padding-block-end: var(--rc-space-3); border-block-end: 2px solid var(--rc-brand); }
    .address { white-space: pre-line; } h1 { font-size: var(--rc-text-xl); }
    .patient { padding: var(--rc-space-3); border: 1px solid var(--rc-border); border-radius: var(--rc-radius); }
    footer { display: grid; justify-items: start; gap: var(--rc-space-1); margin-block-start: var(--rc-space-6); break-inside: avoid; }
    .signature { inline-size: 12rem; block-size: 4rem; background: none; } .line { inline-size: 12rem; block-size: 3rem; border-block-end: 1px solid var(--rc-text); }
    @media (max-width: 600px) { article { padding: var(--rc-space-4); } }
    @media print { .screen { display: none; } article { max-inline-size: none; padding: 0; border: 0; } }
  `,
})
export class Paper {
  readonly heading = input.required<string>();
  readonly head = input.required<PrintHead>();
  readonly patient = input.required<Person>();
  readonly signed = input(true);
  protected readonly sex = SEX_LABEL;
  protected print = () => window.print();
}
