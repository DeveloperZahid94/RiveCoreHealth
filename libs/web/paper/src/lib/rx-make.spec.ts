import { TestBed } from '@angular/core/testing';
import type { RxDental } from '@rivecore/contracts';
import { I18n } from '@rivecore/web-core';
import { makeRx, type RxSource, rxTeeth } from './rx-make';
import { paperWords } from './words';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const condition = (code: string, name: string, treatment: boolean) => ({ code, name, slot: 'surface', symbol: treatment ? 'filling' : 'caries', treatment, covers: false });
const dental: RxDental = {
  numbering: 'fdi', day: '2027-03-01', conditions: [condition('caries', 'Decay', false), condition('filling', 'Filling', true)],
  records: [
    { id: id(1), tooth: 16, surfaces: ['O'], code: 'caries', day: '2027-02-01', removedOn: null, thisVisit: false },
    { id: id(2), tooth: 26, surfaces: ['M'], code: 'filling', day: '2027-03-01', removedOn: null, thisVisit: true },
  ],
  plans: [{ name: 'Repair', status: 'accepted', day: '2027-02-01', net: '150.00', tax: '0.00', total: '150.00', items: [
    { phase: 1, name: 'Filling', tooth: 16, surfaces: ['O'], chartCode: 'filling', toothText: '16 O', quantity: 1, amount: '75.00', doneOn: null },
    { phase: 1, name: 'Filling', tooth: 26, surfaces: ['M'], chartCode: 'filling', toothText: '26 M', quantity: 1, amount: '75.00', doneOn: '2027-03-01' },
  ] }],
};
const source = (paper: Partial<RxSource['paper']>, d: RxDental | null = dental): RxSource => ({
  title: 'Prescription', facts: [], warning: null, medicines: [], head: { name: 'Test' }, note: null, logo: null, signature: null, dental: d, money: (a) => `$${a}`,
  paper: { design: 'classic', color: 'teal', teeth: true, plan: true, prices: true, ...paper },
}) as unknown as RxSource;

describe('makeRx', () => {
  const i18n = () => { const i = TestBed.inject(I18n); i.add(paperWords); return i; };
  it('lists each tooth once: what was found, done and is still planned', () => {
    const { list } = rxTeeth(dental, i18n())!;
    expect(list.map((x) => x.label)).toEqual(['16', '26']);
    expect(list[0].notes).toMatch(/Decay O, .*Filling O/);
    expect(list[1].notes).toContain('Filling M');
    expect(list[1].notes.split(', ')).toHaveLength(1); // what is done is not planned any more
  });
  it('leaves out what the clinic switched off', () => {
    expect(makeRx(source({}), i18n()).plans).toMatchObject([{ total: '$150.00', items: [{ tooth: '16 O', done: false }, { tooth: '26 M', done: true }] }]);
    expect(makeRx(source({ prices: false }), i18n()).plans[0].total).toBeNull();
    expect(makeRx(source({ teeth: false, plan: false }), i18n())).toMatchObject({ teeth: null, plans: [] });
    expect(makeRx(source({}, null), i18n())).toMatchObject({ teeth: null, plans: [] });
  });
});
