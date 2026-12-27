/** Times per day. Missing: it depends on the patient, so nothing is worked out. */
const PER_DAY: Partial<Record<string, number>> = {
  once_daily: 1, twice_daily: 2, three_daily: 3, four_daily: 4, every_4_hours: 6, every_6_hours: 4, every_8_hours: 3, at_night: 1, alternate_days: 0.5, weekly: 1 / 7,
};
/** Only what is counted. "5 ml" or "2 puffs" says nothing about how many bottles or inhalers. */
const COUNTED = /^(\d+(?:\.\d+)?|½|1\/2)\s*(tablets?|capsules?|sachets?|suppositor(?:y|ies)|patch(?:es)?|lozenges?)$/i;

/**
 * How many to hand out: dose x times per day x days, rounded up. Null when it cannot be known;
 * the prescriber then types it. A calculation, not advice (C-9).
 */
export function rxQuantity(dose: string, frequency: string, days: number | null): number | null {
  const each = COUNTED.exec(dose.trim())?.[1];
  if (!each) return null;
  const n = each === '½' || each === '1/2' ? 0.5 : Number(each);
  if (frequency === 'single_dose') return Math.ceil(n);
  const perDay = PER_DAY[frequency];
  return perDay && days && n ? Math.ceil(Math.round(n * perDay * days * 1000) / 1000) : null;
}

/** Body mass index with one decimal; null without both values. */
export const bmi = (weightKg: number | null, heightCm: number | null) => (weightKg && heightCm ? Math.round((weightKg / (heightCm / 100) ** 2) * 10) / 10 : null);
