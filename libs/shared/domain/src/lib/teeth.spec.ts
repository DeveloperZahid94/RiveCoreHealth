import { ARCHES, dentitionAt, marksOn, type Surface, toothLabel, type ToothRecord, toothText } from '../index';

const CONDITIONS = [
  { code: 'caries', slot: 'surface', covers: false }, { code: 'filling', slot: 'surface', covers: false }, { code: 'crown', slot: 'crown', covers: false }, { code: 'root_canal', slot: 'root', covers: false },
  { code: 'extracted', slot: 'presence', covers: true }, { code: 'implant', slot: 'presence', covers: true }, { code: 'sound', slot: 'presence', covers: true },
];
let n = 0;
const mark = (tooth: number, code: string, day: string, surfaces: Surface[] = [], removedOn: string | null = null): ToothRecord => ({ id: String(++n), tooth, code, surfaces, day, removedOn });
const shown = (records: ToothRecord[], day: string | null, tooth = 16) => (marksOn(records, CONDITIONS, day).get(tooth) ?? []).map((m) => m.code + m.surfaces.join(''));

describe('teeth', () => {
  it('numbers every tooth in both systems, in the order they are drawn', () => {
    const universal = (row: readonly number[]) => row.map((t) => toothLabel(t, 'universal'));
    expect([...universal(ARCHES.adultUpper), ...universal([...ARCHES.adultLower].reverse())]).toEqual(Array.from({ length: 32 }, (_, i) => String(i + 1)));
    expect([...universal(ARCHES.primaryUpper), ...universal([...ARCHES.primaryLower].reverse())].join('')).toBe('ABCDEFGHIJKLMNOPQRST');
    expect(ARCHES.adultUpper.slice(0, 2).map((t) => toothLabel(t, 'fdi'))).toEqual(['18', '17']);
  });
  it('writes surfaces in one order, and the edge of a front tooth as I', () => {
    expect(toothText(16, ['D', 'O', 'M'], 'fdi')).toBe('16 MOD');
    expect(toothText(11, ['O'], 'universal')).toBe('8 I');
    expect(toothText(18, [], 'fdi')).toBe('18');
  });
  it('opens with the teeth of the age', () => expect([4, 6, 12, 13].map(dentitionAt)).toEqual(['primary', 'mixed', 'mixed', 'adult']));

  it('shows the newest mark of each surface', () => {
    const records = [mark(16, 'caries', '2026-01-01', ['M', 'O']), mark(16, 'filling', '2026-02-01', ['O']), mark(16, 'root_canal', '2026-02-01')];
    expect(shown(records, null)).toEqual(['cariesM', 'fillingO', 'root_canal']);
    expect(shown(records, '2026-01-31')).toEqual(['cariesMO']);
    expect(shown(records, '2025-12-31')).toEqual([]);
    expect(shown(records, null, 17)).toEqual([]);
  });
  it('hides what an extraction took away, and starts again with an implant', () => {
    const records = [mark(16, 'filling', '2026-01-01', ['O']), mark(16, 'crown', '2026-01-02'), mark(16, 'extracted', '2026-03-01'), mark(16, 'implant', '2026-06-01'), mark(16, 'crown', '2026-07-01')];
    expect(shown(records, '2026-02-01')).toEqual(['fillingO', 'crown']);
    expect(shown(records, '2026-03-01')).toEqual(['extracted']);
    expect(shown(records, null)).toEqual(['implant', 'crown']);
  });
  it('keeps a mark that was taken off on the days before', () => {
    const records = [mark(16, 'filling', '2026-01-01', ['O']), mark(16, 'extracted', '2026-01-05', [], '2026-01-10')];
    expect(shown(records, '2026-01-09')).toEqual(['extracted']);
    expect(shown(records, '2026-01-10')).toEqual(['fillingO']);
    expect(shown(records, null)).toEqual(['fillingO']);
  });
  it('is no longer sound after a finding', () => expect(shown([mark(16, 'sound', '2026-01-01'), mark(16, 'caries', '2026-01-02', ['B'])], null)).toEqual(['cariesB']));
});
