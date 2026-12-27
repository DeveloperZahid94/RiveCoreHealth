import type { DentalChart, PlanStatus, TreatmentPlan } from '@rivecore/contracts';
import { isFront, isPrimary, marksOn, place, quadrant, type Surface, surfacesText } from '@rivecore/domain';
import type { ToothMark } from '@rivecore/ui';
import type { I18n } from '@rivecore/web-core';

const SIDE = ['staff.tooth.upperRight', 'staff.tooth.upperLeft', 'staff.tooth.lowerLeft', 'staff.tooth.lowerRight'];
const ADULT = ['staff.tooth.centralIncisor', 'staff.tooth.lateralIncisor', 'staff.tooth.canine', 'staff.tooth.firstPremolar', 'staff.tooth.secondPremolar', 'staff.tooth.firstMolar', 'staff.tooth.secondMolar', 'staff.tooth.thirdMolar'];
const PRIMARY = ['staff.tooth.primaryCentralIncisor', 'staff.tooth.primaryLateralIncisor', 'staff.tooth.primaryCanine', 'staff.tooth.primaryFirstMolar', 'staff.tooth.primarySecondMolar'];
/** "upper right first molar" */
export const toothName = (i18n: I18n, tooth: number) => `${i18n.t(SIDE[(quadrant(tooth) - 1) % 4])} ${i18n.t((isPrimary(tooth) ? PRIMARY : ADULT)[place(tooth) - 1])}`;

export const SURFACE_LABEL: Record<Surface, string> = { M: 'staff.surface.mesial', O: 'staff.surface.occlusal', D: 'staff.surface.distal', B: 'staff.surface.buccal', L: 'staff.surface.lingual' };
export const PLAN_STATUS: Record<PlanStatus, { label: string; badge: string }> = {
  draft: { label: 'staff.plan.draft', badge: '' }, presented: { label: 'staff.plan.presented', badge: 'rc-badge-info' }, accepted: { label: 'staff.plan.accepted', badge: 'rc-badge-success' }, in_progress: { label: 'staff.plan.inProgress', badge: 'rc-badge-info' },
  completed: { label: 'staff.plan.completed', badge: 'rc-badge-success' }, declined: { label: 'staff.plan.declined', badge: 'rc-badge-warning' }, stopped: { label: 'staff.plan.stopped', badge: 'rc-badge-warning' }, replaced: { label: 'staff.plan.replaced', badge: '' },
};

/** Something for a tooth: planned, or done in the visit that is open. */
export interface ToothWork { tooth: number | null; surfaces: readonly Surface[]; chartCode: string | null; name: string }

const OPEN: readonly PlanStatus[] = ['draft', 'presented', 'accepted', 'in_progress'];
/** What was still to be done on a day; null is now. A new version hides the lines it took over from the old one. */
export function plannedOn(plans: readonly TreatmentPlan[], day: string | null) {
  const open = plans.filter((p) => (day === null ? OPEN.includes(p.status) : p.presentedOn !== null && p.presentedOn <= day && (p.endedOn === null || p.endedOn > day)));
  const items = open.flatMap((p) => p.items).filter((i) => i.doneOn === null || (day !== null && i.doneOn > day)), taken = new Set(items.map((i) => i.fromItemId));
  return items.filter((i) => !taken.has(i.id));
}
/** The days on which the chart changed, oldest first. */
export const chartDays = ({ records, plans }: DentalChart) =>
  [...new Set([...records.flatMap((r) => [r.day, r.removedOn]), ...plans.flatMap((p) => [p.presentedOn, p.endedOn, ...p.items.map((i) => i.doneOn)])].filter((d): d is string => !!d))].sort();

/** Everything drawn on the teeth, with the words for people who do not see it. */
export function toothMarks(chart: DentalChart, day: string | null, planned: readonly ToothWork[], today: readonly ToothWork[], i18n: I18n): Map<number, ToothMark[]> {
  const known = new Map(chart.conditions.map((c) => [c.code, c])), all = new Map<number, ToothMark[]>();
  const add = (tooth: number, code: string | null, name: string, surfaces: readonly Surface[], layer: ToothMark['layer']) => {
    const c = known.get(code ?? ''), words = [name, surfacesText(tooth, surfaces)].filter(Boolean).join(' ');
    const label = layer === 'planned' ? i18n.t('staff.tooth.planned', { name: words }) : layer === 'today' ? i18n.t('staff.tooth.today', { name: words }) : words;
    const drawn = c && (c.slot !== 'surface' || surfaces.length);
    all.set(tooth, [...(all.get(tooth) ?? []), { slot: drawn ? c.slot : 'other', symbol: drawn ? c.symbol : 'other', surfaces, layer, finding: layer === 'there' && !c?.treatment && !['missing', 'unerupted', 'sound'].includes(code ?? ''), label }]);
  };
  for (const [tooth, marks] of marksOn(chart.records, chart.conditions, day)) for (const m of marks) add(tooth, m.code, known.get(m.code)?.name ?? m.code, m.surfaces, 'there');
  for (const w of planned) if (w.tooth !== null) add(w.tooth, w.chartCode, w.name, w.surfaces, 'planned');
  for (const w of today) if (w.tooth !== null) add(w.tooth, w.chartCode, w.name, w.surfaces, 'today');
  return all;
}
/** "Mesial", or "Edge" for the biting surface when all of the teeth are front teeth. */
export const surfaceLabel = (s: Surface, teeth: readonly number[]) => (s === 'O' && teeth.length > 0 && teeth.every(isFront) ? 'staff.surface.incisal' : SURFACE_LABEL[s]);
