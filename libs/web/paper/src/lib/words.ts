import { isPrimary, place, quadrant } from '@rivecore/domain';
import type { I18n } from '@rivecore/web-core';
import en from '../en.json';

/** The texts of this library. An area adds them with its own: `inject(I18n).add(paperWords)`. */
export const paperWords: Record<string, string> = en;

const SIDE = ['paper.tooth.upperRight', 'paper.tooth.upperLeft', 'paper.tooth.lowerLeft', 'paper.tooth.lowerRight'];
const ADULT = ['paper.tooth.centralIncisor', 'paper.tooth.lateralIncisor', 'paper.tooth.canine', 'paper.tooth.firstPremolar', 'paper.tooth.secondPremolar', 'paper.tooth.firstMolar', 'paper.tooth.secondMolar', 'paper.tooth.thirdMolar'];
const PRIMARY = ['paper.tooth.primaryCentralIncisor', 'paper.tooth.primaryLateralIncisor', 'paper.tooth.primaryCanine', 'paper.tooth.primaryFirstMolar', 'paper.tooth.primarySecondMolar'];
/** "upper right first molar" */
export const toothName = (i18n: I18n, tooth: number) => `${i18n.t(SIDE[(quadrant(tooth) - 1) % 4])} ${i18n.t((isPrimary(tooth) ? PRIMARY : ADULT)[place(tooth) - 1])}`;
