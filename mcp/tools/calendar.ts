import { getLunarInfo } from '../../lib/ziwei/algorithm';
import { BRANCHES } from '../../lib/ziwei/constants';
import { chinaDSTRange, isChinaDST } from '../../lib/ziwei/dst-cn';
import {
  leapMonthOfLunarYear,
  lunarMonthDayCount,
  lunarToSolar,
} from '../../lib/ziwei/lunar-solar';
import {
  calculateTrueSolarTime,
  formatTrueSolarClock,
  isValidGregorianDate,
  resolveZiweiDayOffset,
  shiftGregorianDate,
} from '../../lib/ziwei/true-solar-time';
import type { z } from 'zod';
import type { ConvertCalendarInputSchema, ConvertCalendarOutputSchema } from '../schemas';
import { findCityMatches, formatIsoDate } from './chart';

export type ConvertCalendarInput = z.infer<typeof ConvertCalendarInputSchema>;
export type ConvertCalendarOutput = z.infer<typeof ConvertCalendarOutputSchema>;

function requireDateParts(input: ConvertCalendarInput): { year: number; month: number; day: number } {
  if (input.year === undefined || input.month === undefined || input.day === undefined) {
    throw new RangeError('此模式必須提供 year、month、day。');
  }
  return { year: input.year, month: input.month, day: input.day };
}

export function runConvertCalendar(input: ConvertCalendarInput): ConvertCalendarOutput {
  if (input.mode === 'lookup_city') {
    if (!input.city) {
      throw new RangeError('mode="lookup_city" 時必須提供 city 名稱。');
    }
    return {
      mode: 'lookup_city',
      cities: findCityMatches(input.city, 15),
    };
  }

  const { year, month, day } = requireDateParts(input);

  if (input.mode === 'lunar_to_solar') {
    const solar = lunarToSolar(year, month, day, input.isLeapMonth);
    if (!solar) {
      throw new RangeError(
        `無效的農曆日期：${year}-${input.isLeapMonth ? '閏' : ''}${month}-${day}。`,
      );
    }
    return {
      mode: 'lunar_to_solar',
      solarDate: formatIsoDate(solar.year, solar.month, solar.day),
      lunar: {
        year,
        month,
        day,
        isLeapMonth: input.isLeapMonth,
        leapMonthOfYear: leapMonthOfLunarYear(year),
        monthDayCount: lunarMonthDayCount(year, month, input.isLeapMonth),
      },
      chinaDst: {
        inEffect: isChinaDST(solar.year, solar.month, solar.day),
        yearRange: chinaDSTRange(solar.year),
      },
    };
  }

  if (!isValidGregorianDate(year, month, day)) {
    throw new RangeError(`無效的公曆日期：${year}-${month}-${day}。`);
  }

  if (input.mode === 'solar_to_lunar') {
    const lunar = getLunarInfo(year, month, day);
    const absMonth = Math.abs(lunar.lunarMonth);
    return {
      mode: 'solar_to_lunar',
      solarDate: formatIsoDate(year, month, day),
      lunar: {
        year: lunar.lunarYear,
        month: absMonth,
        day: lunar.lunarDay,
        isLeapMonth: lunar.isLeapMonth,
        leapMonthOfYear: leapMonthOfLunarYear(lunar.lunarYear),
        monthDayCount: lunarMonthDayCount(lunar.lunarYear, absMonth, lunar.isLeapMonth),
        fourPillars: lunar.fourPillars ? [...lunar.fourPillars] : undefined,
      },
      chinaDst: {
        inEffect: isChinaDST(year, month, day),
        yearRange: chinaDSTRange(year),
      },
    };
  }

  // mode === 'true_solar_time'
  if (input.clockHour === undefined) {
    throw new RangeError('mode="true_solar_time" 時必須提供 clockHour（0-23）。');
  }

  let resolvedCity: string | undefined;
  let longitude = input.longitude;
  if (longitude === undefined && input.city) {
    const match = findCityMatches(input.city, 1)[0];
    if (match) {
      longitude = match.longitude;
      resolvedCity = `${match.province}·${match.city}`;
    }
  }

  const solarCalc = calculateTrueSolarTime({
    year,
    month,
    day,
    clockHour: input.clockHour,
    clockMinute: input.clockMinute,
    longitude,
    utcOffsetMinutes: input.utcOffsetMinutes,
  });
  const dayOffset = resolveZiweiDayOffset(solarCalc, input.lateZishi);
  const effDate = dayOffset !== 0
    ? shiftGregorianDate({ year, month, day }, dayOffset)
    : { year, month, day };

  return {
    mode: 'true_solar_time',
    solarDate: formatIsoDate(year, month, day),
    chinaDst: {
      inEffect: isChinaDST(year, month, day),
      yearRange: chinaDSTRange(year),
    },
    trueSolar: {
      corrected: solarCalc.corrected,
      longitude,
      resolvedCity,
      trueSolarClock: formatTrueSolarClock(solarCalc, true),
      longitudeCorrectionMinutes: Number(solarCalc.longitudeCorrectionMinutes.toFixed(2)),
      equationOfTimeMinutes: Number(solarCalc.equationOfTimeMinutes.toFixed(2)),
      totalCorrectionMinutes: Number(solarCalc.totalCorrectionMinutes.toFixed(2)),
      branch: solarCalc.branch,
      branchName: `${BRANCHES[solarCalc.branch] ?? ''}时`,
      dayOffset,
      effectiveSolarDate: formatIsoDate(effDate.year, effDate.month, effDate.day),
    },
  };
}
