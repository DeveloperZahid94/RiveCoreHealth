import type { RxDental, RxPaperSettings } from '@rivecore/contracts';
import { marksOn, type Surface, surfacesText, toothLabel } from '@rivecore/domain';
import type { ToothMark } from '@rivecore/ui';
import type { I18n } from '@rivecore/web-core';
import type { RxPaper } from './rx-paper';
import { toothName } from './words';

/** What the areas know in their own words; the rest is the same for the clinic and its patients. */
export type RxSource = Pick<RxPaper, 'title' | 'facts' | 'warning' | 'medicines' | 'head' | 'note' | 'logo' | 'signature'> & {
  paper: RxPaperSettings; dental: RxDental | null; /** An amount in the clinic's currency. */ money: (amount: string) => string;
};

/** What was found and done on the teeth until that day, and what is still planned. */
export function rxTeeth(d: RxDental, i18n: I18n): RxPaper['teeth'] {
  const known = new Map(d.conditions.map((c) => [c.code, c])), marks = new Map<number, ToothMark[]>();
  const add = (tooth: number, code: string | null, name: string, surfaces: readonly Surface[], layer: ToothMark['layer'], finding = false) => {
    const c = known.get(code ?? ''), words = [name, surfacesText(tooth, surfaces)].filter(Boolean).join(' '), drawn = c && (c.slot !== 'surface' || surfaces.length);
    marks.set(tooth, [...(marks.get(tooth) ?? []), { slot: drawn ? c.slot : 'other', symbol: drawn ? c.symbol : 'other', surfaces, layer, finding,
      label: layer === 'planned' ? i18n.t('paper.mark.plannedName', { name: words }) : layer === 'today' ? i18n.t('paper.mark.todayName', { name: words }) : words }]);
  };
  for (const [tooth, found] of marksOn(d.records, d.conditions, d.day)) for (const m of found) {
    if (m.code === 'sound') continue;
    const c = known.get(m.code), made = !!c?.treatment;
    add(tooth, m.code, c?.name ?? m.code, m.surfaces, made && m.thisVisit ? 'today' : 'there', !made && !['missing', 'unerupted'].includes(m.code));
  }
  const planned = new Set<string>();
  for (const i of d.plans.flatMap((p) => p.items)) {
    const key = `${i.tooth} ${i.name} ${i.surfaces.join('')}`;
    if (i.tooth === null || i.doneOn || planned.has(key)) continue;
    planned.add(key);
    add(i.tooth, i.chartCode, i.name, i.surfaces, 'planned');
  }
  return { numbering: d.numbering, marks, list: [...marks].sort(([a], [b]) => a - b).map(([tooth, m]) => ({ label: toothLabel(tooth, d.numbering), name: toothName(i18n, tooth), notes: m.map((x) => x.label).join(', ') })) };
}

export function makeRx({ paper, dental, money, ...rest }: RxSource, i18n: I18n): RxPaper {
  const t = (key: string) => i18n.t(key);
  return {
    ...rest, design: paper.design, color: paper.color,
    words: { medicines: t('paper.medicines'), teeth: t('paper.teeth'), plan: t('paper.plan'), treatment: t('paper.plan.treatment'), tooth: t('paper.plan.tooth'), price: t('paper.plan.price'), total: t('paper.plan.total'), done: t('paper.plan.done'),
      layers: { finding: t('paper.mark.finding'), there: t('paper.mark.there'), planned: t('paper.mark.planned'), today: t('paper.mark.today') } },
    teeth: dental && paper.teeth ? rxTeeth(dental, i18n) : null,
    plans: !dental || !paper.plan ? [] : dental.plans.filter((p) => p.items.length).map((p) => ({
      name: p.name, total: paper.prices ? money(p.total) : null,
      items: p.items.map((i) => ({ name: i.quantity > 1 ? `${i.name} × ${i.quantity}` : i.name, tooth: i.toothText ?? '', price: money(i.amount), done: !!i.doneOn })),
    })),
  };
}
