import { BRANCHES, STEMS } from '../../lib/ziwei/constants';
import {
  getDaXianSiHua,
  getLiuNianSiHua,
  getLiuRiSiHua,
  getLiuShiSiHua,
  getLiuYueSiHua,
  getSiHuaByStem,
  getYearBranchIndex,
  getYearStemIndex,
} from '../../lib/ziwei/sihua';
import type { SiHua, ZiweiChart } from '../../lib/ziwei/types';
import {
  CHILDHOOD_DAXIAN_INDEX,
  getDaXianIndexForYear,
  isChildhoodYear,
} from '../../lib/ziwei/yunxian-context';
import type { z } from 'zod';
import type {
  QueryYunxianInputSchema,
  QueryYunxianOutputSchema,
  SiHuaLayerOutputSchema,
} from '../schemas';
import { buildChartFromBirthInput, formatDaXians } from './chart';

export type QueryYunxianInput = z.infer<typeof QueryYunxianInputSchema>;
export type QueryYunxianOutput = z.infer<typeof QueryYunxianOutputSchema>;

function findStarPalaceName(chart: ZiweiChart, starName: string): string | undefined {
  return chart.palaces.find((p) => p.stars.some((s) => s.name === starName))?.name;
}

function buildSiHuaLayer(
  chart: ZiweiChart,
  stemName: string,
  transforms: Record<SiHua, string>,
): z.infer<typeof SiHuaLayerOutputSchema> {
  return {
    stemName,
    lu: { star: transforms['禄'], palace: findStarPalaceName(chart, transforms['禄']) },
    quan: { star: transforms['权'], palace: findStarPalaceName(chart, transforms['权']) },
    ke: { star: transforms['科'], palace: findStarPalaceName(chart, transforms['科']) },
    ji: { star: transforms['忌'], palace: findStarPalaceName(chart, transforms['忌']) },
  };
}

export function runQueryYunxian(input: QueryYunxianInput): QueryYunxianOutput {
  const { chart } = buildChartFromBirthInput(input);
  const targetYear = input.targetYear ?? new Date().getUTCFullYear();
  const nominalAge = targetYear - chart.lunarInfo.lunarYear + 1;

  const childhood = isChildhoodYear(chart, targetYear);
  const dxIndex = getDaXianIndexForYear(chart, targetYear);
  const formattedDaXians = formatDaXians(chart);
  const activeDaXian = dxIndex >= 0 ? (formattedDaXians[dxIndex] ?? null) : null;

  const yearStemIdx = getYearStemIndex(targetYear);
  const yearBranchIdx = getYearBranchIndex(targetYear);
  const liuNianPalace = chart.palaces.find((p) => p.branch === yearBranchIdx);

  const natalStemName = STEMS[chart.lunarInfo.yearStem] ?? '';
  const natalLayer = buildSiHuaLayer(
    chart,
    natalStemName,
    getSiHuaByStem(chart.lunarInfo.yearStem),
  );

  const daXianRaw = childhood
    ? getDaXianSiHua(chart, CHILDHOOD_DAXIAN_INDEX, targetYear)
    : dxIndex >= 0
      ? getDaXianSiHua(chart, dxIndex, targetYear)
      : null;
  const daXianLayer = daXianRaw
    ? buildSiHuaLayer(chart, daXianRaw.stemName, daXianRaw.transforms)
    : null;

  const liuNianRaw = getLiuNianSiHua(targetYear);
  const liuNianLayer = buildSiHuaLayer(chart, liuNianRaw.stemName, liuNianRaw.transforms);

  let liuYueLayer: z.infer<typeof SiHuaLayerOutputSchema> | undefined;
  let liuRiLayer: z.infer<typeof SiHuaLayerOutputSchema> | undefined;
  let liuShiLayer: z.infer<typeof SiHuaLayerOutputSchema> | undefined;

  if (input.lunarMonth !== undefined) {
    const liuYueRaw = getLiuYueSiHua(yearStemIdx, input.lunarMonth, {
      isLeapMonth: input.isTargetLeapMonth,
      liuriDay: input.lunarDay,
      nextYearStem: getYearStemIndex(targetYear + 1),
    });
    liuYueLayer = buildSiHuaLayer(chart, liuYueRaw.stemName, liuYueRaw.transforms);

    if (input.lunarDay !== undefined) {
      const liuRiRaw = getLiuRiSiHua(
        targetYear,
        input.lunarMonth,
        input.lunarDay,
        input.isTargetLeapMonth,
      );
      if (!liuRiRaw) {
        throw new RangeError(
          `無效的目標農曆流日：${targetYear}-${input.isTargetLeapMonth ? '閏' : ''}${input.lunarMonth}-${input.lunarDay}。`,
        );
      }
      liuRiLayer = buildSiHuaLayer(chart, liuRiRaw.stemName, liuRiRaw.transforms);

      if (input.targetHourBranch !== undefined) {
        const liuShiRaw = getLiuShiSiHua(liuRiRaw.stemIndex, input.targetHourBranch);
        liuShiLayer = buildSiHuaLayer(chart, liuShiRaw.stemName, liuShiRaw.transforms);
      }
    }
  }

  return {
    targetYear,
    targetYearGanZhi: `${STEMS[yearStemIdx] ?? ''}${BRANCHES[yearBranchIdx] ?? ''}`,
    nominalAge,
    isChildhood: childhood,
    activeDaXian,
    liuNianMingPalace: {
      branch: yearBranchIdx,
      branchName: BRANCHES[yearBranchIdx] ?? '',
      natalPalaceName: liuNianPalace?.name ?? '',
      majorStars: liuNianPalace
        ? liuNianPalace.stars.filter((s) => s.type === 'major').map((s) => s.name)
        : [],
    },
    siHua: {
      natal: natalLayer,
      daXian: daXianLayer,
      liuNian: liuNianLayer,
      ...(liuYueLayer ? { liuYue: liuYueLayer } : {}),
      ...(liuRiLayer ? { liuRi: liuRiLayer } : {}),
      ...(liuShiLayer ? { liuShi: liuShiLayer } : {}),
    },
    daXians: formattedDaXians,
  };
}
