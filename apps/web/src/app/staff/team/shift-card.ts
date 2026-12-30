import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import type { Shift } from '@rivecore/contracts';
import { Icon } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';
import { DayPipe } from '../appointment-text';
import { PrivateImage } from '../private-image';

/** From one check-in to its check-out, with the pictures and the places. Buttons go inside. */
@Component({
  selector: 'rc-shift-card',
  imports: [DayPipe, Icon, PrivateImage, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = shift();
    <p class="head"><strong>{{ s.day | day }}</strong>&ngsp;<span class="rc-muted">{{ s.branch }}</span></p>
    <div class="ways">
      @for (w of ways; track w.key) {
        <div class="way"><h3>{{ w.label | t }}</h3>
          @if (s[w.key]; as x) {
            <div class="line">@if (x.photo) {<button type="button" class="photo" [class.big]="big() === w.key" [attr.aria-expanded]="big() === w.key" [attr.aria-label]="'staff.team.enlarge' | t" (click)="big.set(big() === w.key ? null : w.key)"><rc-private-image [path]="'shifts/' + s.id + '/photo/' + w.key" [alt]="'staff.team.picture' | t" /></button>} @else {<span class="none"><rc-icon name="camera" /><span class="rc-spoken">{{ (s.tracesGone ? 'staff.team.deleted' : 'staff.team.noPicture') | t }}</span></span>}
              <div><strong class="time">{{ x.at.time }}</strong>
                @if (x.lat !== null) {<span class="place" [class.away]="x.away"><rc-icon [name]="x.away ? 'alert' : 'pin'" />{{ (x.metres === null ? 'staff.team.placeKnown' : x.away ? 'staff.team.away' : 'staff.team.near') | t: { m: x.metres ?? 0 } }}</span>
                  <a [href]="'https://www.openstreetmap.org/?mlat=' + x.lat + '&mlon=' + x.lng + '#map=17/' + x.lat + '/' + x.lng" target="_blank" rel="noopener noreferrer">{{ 'staff.team.map' | t }}</a>}
                @else if (!s.changedBy && !s.tracesGone) {<span class="rc-muted">{{ 'staff.team.noPlace' | t }}</span>}</div></div>
            @if (x.note) {<p class="note">{{ x.note }}</p>}
          } @else {<p class="rc-muted">{{ (s.missed ? 'staff.team.forgot' : 'staff.team.stillHere') | t }}</p>}
        </div>
      }
    </div>
    @if (s.changedBy) {<p class="note"><rc-icon name="info" /> {{ 'staff.team.changedBy' | t: { name: s.changedBy } }} {{ s.changeNote }}</p>}
    @if (s.tracesGone) {<p class="rc-muted">{{ 'staff.team.deleted' | t }}</p>}
    <ng-content />
  `,
  styles: `
    :host { display: grid; gap: var(--rc-space-3); padding: var(--rc-space-4); border: 1px solid var(--rc-border); border-radius: var(--rc-radius-card); background: var(--rc-surface-raised); }
    .ways { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: var(--rc-space-4); } h3 { margin-block-end: var(--rc-space-2); color: var(--rc-text-muted); font-size: var(--rc-text-xs); font-weight: 600; }
    .line { display: flex; gap: var(--rc-space-3); } .line > div { display: grid; align-content: start; gap: 2px; } .time { font-size: var(--rc-text-lg); }
    .photo { flex: none; padding: 0; border: 0; border-radius: var(--rc-radius-card); background: none; cursor: zoom-in; } .photo rc-private-image { inline-size: 6rem; block-size: 6rem; } .photo.big { cursor: zoom-out; } .photo.big rc-private-image { inline-size: min(14rem, 60vw); block-size: min(14rem, 60vw); } .line:has(.big) { flex-wrap: wrap; }
    .none { display: grid; flex: none; place-items: center; inline-size: 6rem; block-size: 6rem; border-radius: var(--rc-radius-card); background: var(--rc-surface-sunken); color: var(--rc-text-muted); }
    .place { display: flex; align-items: center; gap: var(--rc-space-1); } .away { color: var(--rc-danger); font-weight: 600; } .note { overflow-wrap: anywhere; font-size: var(--rc-text-sm); } a { display: inline-flex; align-items: center; min-block-size: 24px; }
  `,
})
export class ShiftCard {
  readonly shift = input.required<Shift>();
  protected readonly big = signal<'in' | 'out' | null>(null);
  protected readonly ways = [{ key: 'in', label: 'staff.team.in' }, { key: 'out', label: 'staff.team.out' }] as const;
}
