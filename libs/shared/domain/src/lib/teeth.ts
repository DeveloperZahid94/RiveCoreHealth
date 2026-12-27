/**
 * Teeth (DN-1 to DN-6). A tooth is always its FDI number: quadrant and place, 11 to 48 for adults,
 * 51 to 85 for primary teeth. How it is shown is a setting of the clinic.
 */
export type Numbering = 'fdi' | 'universal';
export type Surface = 'M' | 'O' | 'D' | 'B' | 'L';
export const SURFACES: readonly Surface[] = ['M', 'O', 'D', 'B', 'L'];
export type Dentition = 'adult' | 'primary' | 'mixed';

const row = (right: number, left: number, count: number) => [...Array.from({ length: count }, (_, i) => right * 10 + count - i), ...Array.from({ length: count }, (_, i) => left * 10 + i + 1)];
/** As the dentist looks at the patient: the patient's right side is on the left. */
export const ARCHES = { adultUpper: row(1, 2, 8), primaryUpper: row(5, 6, 5), primaryLower: row(8, 7, 5), adultLower: row(4, 3, 8) } as const;

export const quadrant = (tooth: number) => Math.floor(tooth / 10);
export const place = (tooth: number) => tooth % 10;
export const isPrimary = (tooth: number) => tooth > 50;
export const isUpper = (tooth: number) => [1, 2, 5, 6].includes(quadrant(tooth));
/** Incisors and canines: the biting surface is an edge. */
export const isFront = (tooth: number) => place(tooth) <= 3;
/** On the right side of the drawing, which is the patient's left. */
export const isLeft = (tooth: number) => [2, 3, 6, 7].includes(quadrant(tooth));

/** The same rule as core.tooth_label in the database. */
export function toothLabel(tooth: number, numbering: Numbering): string {
  if (numbering === 'fdi') return String(tooth);
  const n = place(tooth), q = quadrant(tooth);
  return q <= 4 ? String([9 - n, 8 + n, 25 - n, 24 + n][q - 1]) : String.fromCharCode([70 - n, 69 + n, 80 - n, 79 + n][q - 5]);
}
/** "MOD", or "MID" on a front tooth. */
export const surfacesText = (tooth: number, surfaces: readonly Surface[]) => SURFACES.filter((s) => surfaces.includes(s)).map((s) => (s === 'O' && isFront(tooth) ? 'I' : s)).join('');
export const toothText = (tooth: number, surfaces: readonly Surface[], numbering: Numbering) => [toothLabel(tooth, numbering), surfacesText(tooth, surfaces)].filter(Boolean).join(' ');

/** What the chart opens with. Primary teeth start to change at about six. */
export const dentitionAt = (years: number): Dentition => (years < 6 ? 'primary' : years < 13 ? 'mixed' : 'adult');

export interface ToothCondition { code: string; slot: string; covers: boolean }
export interface ToothRecord { id: string; tooth: number; surfaces: Surface[]; code: string; day: string; removedOn: string | null }

/**
 * What the chart shows on a day; null is now (DN-6, C-7). Records come oldest first. A newer mark takes
 * the place of an older one in the same slot, on the same surface; some, like an extraction, hide
 * everything before them.
 */
export function marksOn<R extends ToothRecord>(records: readonly R[], conditions: readonly ToothCondition[], day: string | null): Map<number, R[]> {
  const known = new Map(conditions.map((c) => [c.code, c])), chart = new Map<number, R[]>();
  for (const r of records) {
    const c = known.get(r.code);
    if (!c || (day !== null && r.day > day) || (r.removedOn !== null && (day === null || r.removedOn <= day))) continue;
    const before = c.covers ? [] : (chart.get(r.tooth) ?? []).flatMap((m): R[] => {
      const slot = known.get(m.code)?.slot;
      if (m.code === 'sound') return []; // not any more
      if (slot !== c.slot) return [m];
      if (c.slot !== 'surface') return [];
      const surfaces = m.surfaces.filter((s) => !r.surfaces.includes(s));
      return surfaces.length ? [{ ...m, surfaces }] : [];
    });
    chart.set(r.tooth, [...before, r]);
  }
  return chart;
}
