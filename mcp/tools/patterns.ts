import { BRANCHES } from '../../lib/ziwei/constants';
import { detectPatterns, getMingGongSummary } from '../../lib/ziwei/patterns';
import { detectDingZa } from '../../lib/ziwei/patterns-dingza';
import type { z } from 'zod';
import type { AnalyzePatternsInputSchema, AnalyzePatternsOutputSchema } from '../schemas';
import { buildChartFromBirthInput, formatIsoDate } from './chart';

export type AnalyzePatternsInput = z.infer<typeof AnalyzePatternsInputSchema>;
export type AnalyzePatternsOutput = z.infer<typeof AnalyzePatternsOutputSchema>;

export function runAnalyzePatterns(input: AnalyzePatternsInput): AnalyzePatternsOutput {
  const { chart } = buildChartFromBirthInput(input);
  const mingSummary = getMingGongSummary(chart);
  const rawPatterns = detectPatterns(chart);

  const patterns = rawPatterns.map((pat) => ({
    name: pat.name,
    level: pat.level,
    description: pat.description,
    palaces: pat.palaces,
    required: pat.conditions?.required,
    bonus: pat.conditions?.bonus,
    breaking: pat.conditions?.breaking,
    source: pat.source,
  }));

  const dingZa = input.includeDingZa
    ? detectDingZa(chart, { age: input.targetAge ?? chart.currentAge }).map((hit) => ({
        no: hit.no,
        name: hit.name,
        unit: hit.unit,
        status: hit.status,
        startAge: hit.startAge,
        endAge: hit.endAge,
        palaceName: hit.palaceName,
        note: hit.note,
        detail: hit.detail,
      }))
    : undefined;

  return {
    solarDate: formatIsoDate(chart.birthInfo.year, chart.birthInfo.month, chart.birthInfo.day),
    hourBranchName: `${BRANCHES[chart.birthInfo.hour] ?? ''}时`,
    wuxingJuName: chart.wuxingJuName,
    mingGongSummary: mingSummary,
    totalPatterns: patterns.length,
    patterns,
    ...(dingZa ? { dingZa } : {}),
  };
}
