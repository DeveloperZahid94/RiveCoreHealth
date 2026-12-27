import { signal } from '@angular/core';
import { type Surface, SURFACES } from '@rivecore/domain';

/**
 * Which teeth and surfaces are chosen. The page makes one and hands it to every part of the chart, so
 * there is never a second copy: a quick tap after "Clear" must not bring the earlier teeth back.
 */
export class ToothChoice {
  readonly teeth = signal<readonly number[]>([]);
  readonly surfaces = signal<readonly Surface[]>([]);

  toggle(tooth: number): void {
    this.teeth.update((all) => (all.includes(tooth) ? all.filter((t) => t !== tooth) : [...all, tooth]));
  }
  flip(s: Surface): void {
    this.surfaces.update((all) => (all.includes(s) ? all.filter((x) => x !== s) : SURFACES.filter((x) => x === s || all.includes(x))));
  }
  clear(): void {
    this.teeth.set([]);
    this.surfaces.set([]);
  }
}
