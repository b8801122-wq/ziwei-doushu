import { BRANCHES } from '../../lib/ziwei/constants';
import { HEMING_SCORE_CRITERIA, STAR_IN_FUQI_GU } from '../../lib/ziwei/heming-knowledge';
import { getSiHuaByStem } from '../../lib/ziwei/sihua';
import type { Palace, SiHua, ZiweiChart } from '../../lib/ziwei/types';
import type { z } from 'zod';
import type { CompareChartsInputSchema, CompareChartsOutputSchema } from '../schemas';
import { buildChartFromBirthInput, formatIsoDate } from './chart';

export type CompareChartsInput = z.infer<typeof CompareChartsInputSchema>;
export type CompareChartsOutput = z.infer<typeof CompareChartsOutputSchema>;

function findPalaceByName(chart: ZiweiChart, name: string): Palace | undefined {
  return chart.palaces.find((p) => p.name === name);
}

function majorStarsOf(palace: Palace | undefined): string[] {
  if (!palace) return [];
  return palace.stars.filter((s) => s.type === 'major').map((s) => s.name);
}

function siHuaLabelsOf(palace: Palace | undefined): string[] {
  if (!palace) return [];
  return palace.stars.filter((s) => s.siHua).map((s) => `${s.name}化${s.siHua}`);
}

function buildPersonBrief(chart: ZiweiChart) {
  const ming = findPalaceByName(chart, '命宫');
  const fuqi = findPalaceByName(chart, '夫妻宫');
  const fude = findPalaceByName(chart, '福德宫');
  const guanlu = findPalaceByName(chart, '官禄宫');

  const fuqiMajorStars = majorStarsOf(fuqi);
  const refStars = fuqiMajorStars.length > 0 ? fuqiMajorStars : (fuqi?.borrowedStars ?? []);
  const fuqiReferences = refStars
    .map((star) => {
      const entry = STAR_IN_FUQI_GU[star];
      if (!entry) return null;
      return {
        star,
        summary: entry.summary,
        good: entry.good,
        bad: entry.bad,
        timing: entry.timing,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return {
    solarDate: formatIsoDate(chart.birthInfo.year, chart.birthInfo.month, chart.birthInfo.day),
    gender: chart.birthInfo.gender,
    wuxingJuName: chart.wuxingJuName,
    mingPalace: {
      branchName: ming ? (BRANCHES[ming.branch] ?? '') : '',
      majorStars: majorStarsOf(ming),
      siHua: siHuaLabelsOf(ming),
    },
    fuqiPalace: {
      branchName: fuqi ? (BRANCHES[fuqi.branch] ?? '') : '',
      majorStars: fuqiMajorStars,
      siHua: siHuaLabelsOf(fuqi),
      isEmpty: Boolean(fuqi?.isEmpty),
      borrowedStars: fuqi?.borrowedStars,
    },
    fudePalace: {
      branchName: fude ? (BRANCHES[fude.branch] ?? '') : '',
      majorStars: majorStarsOf(fude),
      siHua: siHuaLabelsOf(fude),
    },
    guanluPalace: {
      branchName: guanlu ? (BRANCHES[guanlu.branch] ?? '') : '',
      majorStars: majorStarsOf(guanlu),
    },
    fuqiReferences,
  };
}

function computeCrossSiHua(source: ZiweiChart, target: ZiweiChart) {
  const transforms = getSiHuaByStem(source.lunarInfo.yearStem);
  const order: SiHua[] = ['禄', '权', '科', '忌'];
  return order.map((siHua) => {
    const star = transforms[siHua];
    const targetPalace = target.palaces.find((p) => p.stars.some((s) => s.name === star))?.name ?? '未知';
    return { siHua, star, targetPalace };
  });
}

function effectiveStars(palace: Palace | undefined): string[] {
  if (!palace) return [];
  const majors = majorStarsOf(palace);
  return majors.length > 0 ? majors : (palace.borrowedStars ?? []);
}

export function runCompareCharts(input: CompareChartsInput): CompareChartsOutput {
  const { chart: chartA } = buildChartFromBirthInput(input.personA);
  const { chart: chartB } = buildChartFromBirthInput(input.personB);

  const aFuqiStars = effectiveStars(findPalaceByName(chartA, '夫妻宫'));
  const bMingStars = effectiveStars(findPalaceByName(chartB, '命宫'));
  const bFuqiStars = effectiveStars(findPalaceByName(chartB, '夫妻宫'));
  const aMingStars = effectiveStars(findPalaceByName(chartA, '命宫'));

  return {
    relationType: input.relationType,
    personA: buildPersonBrief(chartA),
    personB: buildPersonBrief(chartB),
    interactions: {
      aFuqiMatchesBMing: aFuqiStars.filter((s) => bMingStars.includes(s)),
      bFuqiMatchesAMing: bFuqiStars.filter((s) => aMingStars.includes(s)),
      aNatalSiHuaIntoB: computeCrossSiHua(chartA, chartB),
      bNatalSiHuaIntoA: computeCrossSiHua(chartB, chartA),
    },
    scoreCriteria: Object.entries(HEMING_SCORE_CRITERIA).map(([level, description]) => ({
      level,
      description,
    })),
  };
}
