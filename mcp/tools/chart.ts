import { generateChart } from '../../lib/ziwei/algorithm';
import { generateTrueSolarChart } from '../../lib/ziwei/chart-entry';
import { PROVINCES } from '../../lib/ziwei/cities';
import { shiftClock } from '../../lib/ziwei/clock-adjust';
import { BRANCHES, STEMS } from '../../lib/ziwei/constants';
import { isChinaDST } from '../../lib/ziwei/dst-cn';
import { lunarToSolar } from '../../lib/ziwei/lunar-solar';
import { detectPatterns, getMingGongSummary } from '../../lib/ziwei/patterns';
import { getSiHuaByStem } from '../../lib/ziwei/sihua';
import {
  calculateTrueSolarTime,
  formatTrueSolarClock,
  isValidGregorianDate,
  resolveZiweiDayOffset,
} from '../../lib/ziwei/true-solar-time';
import type { BirthInfo, ZiweiChart } from '../../lib/ziwei/types';
import { getDaXianStartYear } from '../../lib/ziwei/yunxian-context';
import type { z } from 'zod';
import type {
  BirthInput,
  GenerateChartInputSchema,
  GenerateChartOutputSchema,
  TrueSolarInfoOutputSchema,
} from '../schemas';

export type GenerateChartInput = z.infer<typeof GenerateChartInputSchema>;
export type GenerateChartOutput = z.infer<typeof GenerateChartOutputSchema>;

export interface CityMatch {
  province: string;
  city: string;
  longitude: number;
}

function normalizeCityQuery(raw: string): string {
  return raw.trim().replace(/[省市区县市區縣]$/u, '');
}

/**
 * Look up Chinese / Taiwan / HK / Macau city longitudes from lib/ziwei/cities.ts.
 * Supports simplified/traditional common aliases for Taiwan & HK/Macau.
 */
const TRADITIONAL_CITY_ALIASES: Record<string, string> = {
  '台北': '台北',
  '臺北': '台北',
  '新北': '新北',
  '台中': '台中',
  '臺中': '台中',
  '台南': '台南',
  '臺南': '台南',
  '高雄': '高雄',
  '桃園': '桃园',
  '新竹': '新竹',
  '澳門': '澳门',
  '廣州': '广州',
  '蘇州': '苏州',
  '鄭州': '郑州',
  '重慶': '渝中',
  '長沙': '长沙',
  '瀋陽': '沈阳',
  '廈門': '厦门',
  '青島': '青岛',
};

export function findCityMatches(query: string, limit = 10): CityMatch[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const normalized = normalizeCityQuery(TRADITIONAL_CITY_ALIASES[trimmed] ?? trimmed);
  const exact: CityMatch[] = [];
  const partial: CityMatch[] = [];

  for (const province of PROVINCES) {
    for (const city of province.cities) {
      const cityNorm = normalizeCityQuery(city.name);
      if (city.name === trimmed || cityNorm === normalized) {
        exact.push({ province: province.name, city: city.name, longitude: city.longitude });
      } else if (city.name.includes(normalized) || province.name.includes(normalized)) {
        partial.push({ province: province.name, city: city.name, longitude: city.longitude });
      }
    }
  }

  return [...exact, ...partial].slice(0, limit);
}

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export interface ResolvedChartBundle {
  chart: ZiweiChart;
  trueSolar: z.infer<typeof TrueSolarInfoOutputSchema>;
}

/**
 * Resolve solar/lunar calendar, optional city longitude, optional China DST clock shift,
 * and true solar time correction before invoking the core Ziwei engine.
 */
export function buildChartFromBirthInput(input: BirthInput): ResolvedChartBundle {
  if (input.hourBranch === undefined && input.clockHour === undefined) {
    throw new RangeError('必須提供 hourBranch（時辰地支 0-11）或 clockHour（鐘錶小時 0-23）其一。');
  }

  let solarYear = input.year;
  let solarMonth = input.month;
  let solarDay = input.day;

  if (input.calendar === 'lunar') {
    const converted = lunarToSolar(input.year, input.month, input.day, input.isLeapMonth);
    if (!converted) {
      throw new RangeError(
        `無效的農曆日期：${input.year}-${input.isLeapMonth ? '閏' : ''}${input.month}-${input.day}（請確認該年是否存在此閏月或日期）。`,
      );
    }
    solarYear = converted.year;
    solarMonth = converted.month;
    solarDay = converted.day;
  } else if (!isValidGregorianDate(solarYear, solarMonth, solarDay)) {
    throw new RangeError(`無效的公曆日期：${solarYear}-${solarMonth}-${solarDay}。`);
  }

  const chinaDstDetected = isChinaDST(solarYear, solarMonth, solarDay);
  let chinaDstAdjusted = false;

  let resolvedCity: string | undefined;
  let longitude = input.longitude;
  if (longitude === undefined && input.city) {
    const match = findCityMatches(input.city, 1)[0];
    if (match) {
      longitude = match.longitude;
      resolvedCity = `${match.province}·${match.city}`;
    }
  }

  if (input.clockHour !== undefined) {
    let effHour = input.clockHour;
    let effMinute = input.clockMinute ?? 0;

    if (input.adjustChinaDst && chinaDstDetected) {
      const shifted = shiftClock(
        { clockHour: String(effHour), clockMinute: String(effMinute) },
        -60,
      );
      if (!shifted) {
        throw new RangeError(
          '中國夏令時減 1 小時後跨回前一日（00:00–00:59），請先手動調整為前一日 23:xx 後再排盤。',
        );
      }
      effHour = Number(shifted.clockHour);
      effMinute = Number(shifted.clockMinute);
      chinaDstAdjusted = true;
    }

    const solarCalc = calculateTrueSolarTime({
      year: solarYear,
      month: solarMonth,
      day: solarDay,
      clockHour: effHour,
      clockMinute: effMinute,
      longitude,
      utcOffsetMinutes: input.utcOffsetMinutes,
    });
    const dayOffset = resolveZiweiDayOffset(solarCalc, input.lateZishi);

    const birthInfo: BirthInfo = {
      year: solarYear,
      month: solarMonth,
      day: solarDay,
      hour: solarCalc.branch,
      gender: input.gender,
      longitude,
      origInput: {
        year: solarYear,
        month: solarMonth,
        day: solarDay,
        clockHour: effHour,
        clockMinute: effMinute,
      },
    };

    const chart = generateTrueSolarChart(
      birthInfo,
      {
        year: solarYear,
        month: solarMonth,
        day: solarDay,
        clockHour: effHour,
        clockMinute: effMinute,
        utcOffsetMinutes: input.utcOffsetMinutes,
      },
      {
        lateZishi: input.lateZishi,
        leapMonth: input.leapMonth,
        utcOffsetMinutes: input.utcOffsetMinutes,
      },
    );

    return {
      chart,
      trueSolar: {
        applied: solarCalc.corrected,
        resolvedCity,
        longitude,
        trueSolarClock: formatTrueSolarClock(solarCalc),
        totalCorrectionMinutes: Number(solarCalc.totalCorrectionMinutes.toFixed(2)),
        dayOffset,
        chinaDstDetected,
        chinaDstAdjusted,
      },
    };
  }

  const chart = generateChart(
    {
      year: solarYear,
      month: solarMonth,
      day: solarDay,
      hour: input.hourBranch!,
      gender: input.gender,
      longitude,
    },
    { leapMonth: input.leapMonth },
  );

  return {
    chart,
    trueSolar: {
      applied: false,
      resolvedCity,
      longitude,
      chinaDstDetected,
      chinaDstAdjusted: false,
    },
  };
}

export function formatDaXians(chart: ZiweiChart) {
  return chart.daXians.map((dx, index) => {
    const startYear = getDaXianStartYear(chart, index) ?? (chart.lunarInfo.lunarYear + dx.startAge - 1);
    const endYear = startYear + (dx.endAge - dx.startAge);
    const palace = chart.palaces.find((p) => p.branch === dx.palaceBranch);
    return {
      index,
      startAge: dx.startAge,
      endAge: dx.endAge,
      startYear,
      endYear,
      palaceBranch: dx.palaceBranch,
      palaceBranchName: BRANCHES[dx.palaceBranch] ?? '',
      palaceName: dx.palaceName,
      stemName: palace ? (STEMS[palace.stem] ?? '') : '',
    };
  });
}

export function runGenerateChart(input: GenerateChartInput): GenerateChartOutput {
  const { chart, trueSolar } = buildChartFromBirthInput(input);
  const mingSummary = getMingGongSummary(chart);
  const natalTransforms = getSiHuaByStem(chart.lunarInfo.yearStem);
  const yearStemName = STEMS[chart.lunarInfo.yearStem] ?? '';
  const yearBranchName = BRANCHES[chart.lunarInfo.yearBranch] ?? '';

  const palaces = chart.palaces.map((p) => {
    const stars = input.includeMinorStars
      ? p.stars
      : p.stars.filter((s) => s.type === 'major');

    return {
      branch: p.branch,
      branchName: BRANCHES[p.branch] ?? '',
      stemName: STEMS[p.stem] ?? '',
      name: p.name,
      daXianAge: p.daXianAge,
      isMingGong: Boolean(p.isMingGong),
      isShenGong: Boolean(p.isShenGong),
      isCurrentDaXian: Boolean(p.isCurrentDaXian),
      isEmpty: Boolean(p.isEmpty),
      borrowedFromName: p.borrowedFromName,
      borrowedStars: p.borrowedStars,
      stars: stars.map((s) => {
        const brightness = s.brightnessRaw || s.brightness || undefined;
        const siHua =
          s.siHua === '禄' || s.siHua === '权' || s.siHua === '科' || s.siHua === '忌'
            ? s.siHua
            : undefined;
        return {
          name: s.name,
          type: s.type,
          ...(brightness ? { brightness } : {}),
          ...(siHua ? { siHua } : {}),
        };
      }),
    };
  });

  const patterns = input.includePatterns
    ? detectPatterns(chart).map((pat) => ({
        name: pat.name,
        level: pat.level,
        description: pat.description,
        palaces: pat.palaces,
        required: pat.conditions?.required,
        bonus: pat.conditions?.bonus,
        breaking: pat.conditions?.breaking,
        source: pat.source,
      }))
    : undefined;

  return {
    solarDate: formatIsoDate(chart.birthInfo.year, chart.birthInfo.month, chart.birthInfo.day),
    hourBranch: chart.birthInfo.hour,
    hourBranchName: `${BRANCHES[chart.birthInfo.hour] ?? ''}时`,
    gender: chart.birthInfo.gender,
    yinYangGender: chart.yinYangGender ?? '',
    wuxingJu: chart.wuxingJu,
    wuxingJuName: chart.wuxingJuName,
    mingGongBranch: chart.mingGongBranch,
    mingGongBranchName: BRANCHES[chart.mingGongBranch] ?? '',
    shenGongBranch: chart.shenGongBranch,
    shenGongBranchName: BRANCHES[chart.shenGongBranch] ?? '',
    mingZhu: chart.mingZhu ?? '',
    shenZhu: chart.shenZhu ?? '',
    currentAge: chart.currentAge,
    currentDaXianIndex: chart.currentDaXianIndex,
    lunar: {
      year: chart.lunarInfo.lunarYear,
      month: Math.abs(chart.lunarInfo.lunarMonth),
      day: chart.lunarInfo.lunarDay,
      isLeapMonth: chart.lunarInfo.isLeapMonth,
      yearGanZhi: `${yearStemName}${yearBranchName}`,
      fourPillars: chart.lunarInfo.fourPillars ? [...chart.lunarInfo.fourPillars] : undefined,
      fourPillarsLunar: chart.lunarInfo.fourPillarsLunar
        ? [...chart.lunarInfo.fourPillarsLunar]
        : undefined,
    },
    natalSiHua: {
      stemName: yearStemName,
      lu: natalTransforms['禄'],
      quan: natalTransforms['权'],
      ke: natalTransforms['科'],
      ji: natalTransforms['忌'],
    },
    mingGongSummary: mingSummary,
    trueSolar,
    palaces,
    daXians: formatDaXians(chart),
    ...(patterns ? { patterns } : {}),
  };
}
