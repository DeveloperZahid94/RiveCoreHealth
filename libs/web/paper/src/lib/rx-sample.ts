import type { RxPaperSettings } from '@rivecore/contracts';
import type { ToothMark } from '@rivecore/ui';
import type { I18n } from '@rivecore/web-core';
import { makeRx } from './rx-make';
import type { RxPaper } from './rx-paper';
import { toothName } from './words';

/** An invented prescription, to choose a design by. */
export function sampleRx(i18n: I18n, paper: RxPaperSettings, clinic: { name: string; legalName: string | null; logo: Blob | null; dental: boolean; money: (amount: string) => string }): RxPaper {
  const t = (key: string) => i18n.t(key), planned = (key: string) => i18n.t('paper.mark.plannedName', { name: t(key) });
  const mark = (slot: string, symbol: string, layer: ToothMark['layer'], label: string, finding = false): ToothMark => ({ slot, symbol, surfaces: slot === 'surface' ? ['O', 'D'] : [], layer, finding, label });
  const teeth: [number, ToothMark[]][] = [[16, [mark('surface', 'fill', 'today', i18n.t('paper.mark.todayName', { name: t('paper.sample.filling') }))]], [26, [mark('surface', 'fill', 'there', t('paper.sample.caries'), true)]], [36, [mark('root', 'line', 'there', t('paper.sample.root')), mark('crown', 'ring', 'planned', planned('paper.sample.crown'))]]];
  return {
    ...makeRx({
      paper, dental: null, money: clinic.money, title: t('paper.sample.title'), note: null, logo: clinic.logo, signature: null,
      facts: [[t('paper.sample.patient'), t('paper.sample.name')], [t('paper.sample.issued'), t('paper.sample.day')], [t('paper.sample.until'), t('paper.sample.untilDay')], [t('paper.sample.allergies'), t('paper.sample.none')]],
      medicines: [{ name: t('paper.sample.medicine1'), how: t('paper.sample.how1'), notes: [t('paper.sample.note1')] }, { name: t('paper.sample.medicine2'), how: t('paper.sample.how2'), notes: [t('paper.sample.note2')] }],
      head: { clinic: clinic.name, legalName: clinic.legalName, branch: clinic.name, address: t('paper.sample.address'), phone: t('paper.sample.phone'), practitioner: t('paper.sample.practitioner'), registrationNo: t('paper.sample.registration'), note: null },
    }, i18n),
    teeth: clinic.dental && paper.teeth ? { numbering: 'fdi', marks: new Map(teeth), list: teeth.map(([n, m]) => ({ label: String(n), name: toothName(i18n, n), notes: m.map((x) => x.label).join(', ') })) } : null,
    plans: clinic.dental && paper.plan ? [{ name: '', items: [{ name: t('paper.sample.filling'), tooth: '16 OD', price: clinic.money('80'), done: true }, { name: t('paper.sample.crown'), tooth: '36', price: clinic.money('450'), done: false }], total: paper.prices ? clinic.money('530') : null }] : [],
  };
}
