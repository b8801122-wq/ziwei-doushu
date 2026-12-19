import { z } from 'zod';

/**
 * Shared compact birth input schema reused across chart, pattern, yunxian, and heming tools.
 * Descriptions are intentionally concise to keep LLM tool definitions lightweight.
 */
export const BirthInputSchema = z.object({
  year: z.number().int().min(1900).max(2050).describe('出生年份（1900-2050）'),
  month: z.number().int().min(1).max(12).describe('出生月份（1-12）'),
  day: z.number().int().min(1).max(31).describe('出生日期（1-31）'),
  gender: z.enum(['male', 'female']).describe('性別：male（男）或 female（女）'),
  calendar: z.enum(['solar', 'lunar']).default('solar').describe('曆法：solar（公曆，預設）或 lunar（農曆）'),
  isLeapMonth: z.boolean().default(false).describe('農曆是否為閏月（僅 calendar=lunar 生效）'),
  hourBranch: z
    .number()
    .int()
    .min(0)
    .max(11)
    .optional()
    .describe('時辰地支索引 0-11（0=子…11=亥）；與 clockHour 擇一必填'),
  clockHour: z
    .number()
    .int()
    .min(0)
    .max(23)
    .optional()
    .describe('出生鐘錶小時 0-23（填寫時可搭配經度/城市做真太陽時校正）'),
  clockMinute: z
    .number()
    .int()
    .min(0)
    .max(59)
    .default(0)
    .describe('出生鐘錶分鐘 0-59（預設 0）'),
  city: z.string().min(1).max(40).optional().describe('出生城市名（可自動查經度做真太陽時校正，如「北京」「台北」）'),
  longitude: z
    .number()
    .min(-180)
    .max(180)
    .optional()
    .describe('出生地經度（東經為正、西經為負）；優先於 city'),
  utcOffsetMinutes: z
    .number()
    .int()
    .min(-720)
    .max(840)
    .optional()
    .describe('鐘錶時區標準偏移分鐘（東正西負，預設 480 即 UTC+8）'),
  adjustChinaDst: z
    .boolean()
    .default(false)
    .describe('是否將 1986-1991 中國夏令時鐘錶讀數減 1 小時（預設 false）'),
  lateZishi: z
    .enum(['next-day', 'current-day'])
    .default('next-day')
    .describe('晚子時（23:00-23:59）規則：next-day（次日，預設）或 current-day'),
  leapMonth: z
    .enum(['split', 'next-month', 'prev-month', 'origin-month'])
    .default('split')
    .describe('閏月歸屬流派：split（預設）、next-month、prev-month、origin-month'),
});

export type BirthInput = z.infer<typeof BirthInputSchema>;

export const StarOutputSchema = z.object({
  name: z.string(),
  type: z.enum(['major', 'minor', 'lucky', 'sha']),
  brightness: z.string().optional(),
  siHua: z.enum(['禄', '权', '科', '忌']).optional(),
});

export const PalaceOutputSchema = z.object({
  branch: z.number().int(),
  branchName: z.string(),
  stemName: z.string(),
  name: z.string(),
  daXianAge: z.tuple([z.number().int(), z.number().int()]).optional(),
  isMingGong: z.boolean(),
  isShenGong: z.boolean(),
  isCurrentDaXian: z.boolean(),
  isEmpty: z.boolean(),
  borrowedFromName: z.string().optional(),
  borrowedStars: z.array(z.string()).optional(),
  stars: z.array(StarOutputSchema),
});

export const DaXianOutputSchema = z.object({
  index: z.number().int(),
  startAge: z.number().int(),
  endAge: z.number().int(),
  startYear: z.number().int(),
  endYear: z.number().int(),
  palaceBranch: z.number().int(),
  palaceBranchName: z.string(),
  palaceName: z.string(),
  stemName: z.string(),
});

export const PatternItemOutputSchema = z.object({
  name: z.string(),
  level: z.enum(['excellent', 'good', 'neutral', 'caution']),
  description: z.string(),
  palaces: z.array(z.string()),
  required: z.array(z.string()).optional(),
  bonus: z.array(z.string()).optional(),
  breaking: z.array(z.string()).optional(),
  source: z.string().optional(),
});

export const DingZaItemOutputSchema = z.object({
  no: z.number().int(),
  name: z.string(),
  unit: z.enum(['大限', '流年']),
  status: z.enum(['exact', 'derivable', 'disputed', 'unreachable']),
  startAge: z.number().int().optional(),
  endAge: z.number().int().optional(),
  palaceName: z.string().optional(),
  note: z.string(),
  detail: z.string().optional(),
});

export const TrueSolarInfoOutputSchema = z.object({
  applied: z.boolean(),
  resolvedCity: z.string().optional(),
  longitude: z.number().optional(),
  trueSolarClock: z.string().optional(),
  totalCorrectionMinutes: z.number().optional(),
  dayOffset: z.number().int().optional(),
  chinaDstDetected: z.boolean(),
  chinaDstAdjusted: z.boolean(),
});

export const GenerateChartInputSchema = BirthInputSchema.extend({
  includeMinorStars: z
    .boolean()
    .default(true)
    .describe('是否包含輔煞雜曜（預設 true；false 僅回傳十四主星以節省 Token）'),
  includePatterns: z
    .boolean()
    .default(false)
    .describe('是否一併附帶命盤格局摘要（預設 false）'),
});

export const GenerateChartOutputSchema = z.object({
  solarDate: z.string(),
  hourBranch: z.number().int(),
  hourBranchName: z.string(),
  gender: z.enum(['male', 'female']),
  yinYangGender: z.string(),
  wuxingJu: z.number().int(),
  wuxingJuName: z.string(),
  mingGongBranch: z.number().int(),
  mingGongBranchName: z.string(),
  shenGongBranch: z.number().int(),
  shenGongBranchName: z.string(),
  mingZhu: z.string(),
  shenZhu: z.string(),
  currentAge: z.number().int(),
  currentDaXianIndex: z.number().int(),
  lunar: z.object({
    year: z.number().int(),
    month: z.number().int(),
    day: z.number().int(),
    isLeapMonth: z.boolean(),
    yearGanZhi: z.string(),
    fourPillars: z.array(z.string()).optional(),
    fourPillarsLunar: z.array(z.string()).optional(),
  }),
  natalSiHua: z.object({
    stemName: z.string(),
    lu: z.string(),
    quan: z.string(),
    ke: z.string(),
    ji: z.string(),
  }),
  mingGongSummary: z.object({
    stars: z.array(z.string()),
    keywords: z.array(z.string()),
    nature: z.string(),
  }),
  trueSolar: TrueSolarInfoOutputSchema,
  palaces: z.array(PalaceOutputSchema),
  daXians: z.array(DaXianOutputSchema),
  patterns: z.array(PatternItemOutputSchema).optional(),
});

export const AnalyzePatternsInputSchema = BirthInputSchema.extend({
  includeDingZa: z
    .boolean()
    .default(true)
    .describe('是否包含《全書》定雜局（運限格，預設 true）'),
  targetAge: z
    .number()
    .int()
    .min(1)
    .max(120)
    .optional()
    .describe('指定虛歲過濾定雜局（不填預設依當前虛歲）'),
});

export const AnalyzePatternsOutputSchema = z.object({
  solarDate: z.string(),
  hourBranchName: z.string(),
  wuxingJuName: z.string(),
  mingGongSummary: z.object({
    stars: z.array(z.string()),
    keywords: z.array(z.string()),
    nature: z.string(),
  }),
  totalPatterns: z.number().int(),
  patterns: z.array(PatternItemOutputSchema),
  dingZa: z.array(DingZaItemOutputSchema).optional(),
});

export const SiHuaLayerOutputSchema = z.object({
  stemName: z.string(),
  lu: z.object({ star: z.string(), palace: z.string().optional() }),
  quan: z.object({ star: z.string(), palace: z.string().optional() }),
  ke: z.object({ star: z.string(), palace: z.string().optional() }),
  ji: z.object({ star: z.string(), palace: z.string().optional() }),
});

export const QueryYunxianInputSchema = BirthInputSchema.extend({
  targetYear: z
    .number()
    .int()
    .min(1900)
    .max(2100)
    .optional()
    .describe('目標農曆流年（西元年份，預設今年）'),
  lunarMonth: z
    .number()
    .int()
    .min(1)
    .max(12)
    .optional()
    .describe('選填：目標農曆月（1-12）以計算流月四化'),
  lunarDay: z
    .number()
    .int()
    .min(1)
    .max(30)
    .optional()
    .describe('選填：目標農曆日（1-30，需搭配 lunarMonth）以計算流日四化'),
  isTargetLeapMonth: z
    .boolean()
    .default(false)
    .describe('選填：目標農曆月是否為閏月'),
  targetHourBranch: z
    .number()
    .int()
    .min(0)
    .max(11)
    .optional()
    .describe('選填：目標流時地支索引 0-11（需搭配 lunarMonth 與 lunarDay）'),
});

export const QueryYunxianOutputSchema = z.object({
  targetYear: z.number().int(),
  targetYearGanZhi: z.string(),
  nominalAge: z.number().int(),
  isChildhood: z.boolean(),
  activeDaXian: DaXianOutputSchema.nullable(),
  liuNianMingPalace: z.object({
    branch: z.number().int(),
    branchName: z.string(),
    natalPalaceName: z.string(),
    majorStars: z.array(z.string()),
  }),
  siHua: z.object({
    natal: SiHuaLayerOutputSchema,
    daXian: SiHuaLayerOutputSchema.nullable(),
    liuNian: SiHuaLayerOutputSchema,
    liuYue: SiHuaLayerOutputSchema.optional(),
    liuRi: SiHuaLayerOutputSchema.optional(),
    liuShi: SiHuaLayerOutputSchema.optional(),
  }),
  daXians: z.array(DaXianOutputSchema),
});

export const CompareChartsInputSchema = z.object({
  personA: BirthInputSchema.describe('甲方出生資料'),
  personB: BirthInputSchema.describe('乙方出生資料'),
  relationType: z
    .enum(['marriage', 'business'])
    .default('marriage')
    .describe('合盤場景：marriage（婚戀，預設）或 business（事業合作）'),
});

const PersonBriefSchema = z.object({
  solarDate: z.string(),
  gender: z.enum(['male', 'female']),
  wuxingJuName: z.string(),
  mingPalace: z.object({
    branchName: z.string(),
    majorStars: z.array(z.string()),
    siHua: z.array(z.string()),
  }),
  fuqiPalace: z.object({
    branchName: z.string(),
    majorStars: z.array(z.string()),
    siHua: z.array(z.string()),
    isEmpty: z.boolean(),
    borrowedStars: z.array(z.string()).optional(),
  }),
  fudePalace: z.object({
    branchName: z.string(),
    majorStars: z.array(z.string()),
    siHua: z.array(z.string()),
  }),
  guanluPalace: z.object({
    branchName: z.string(),
    majorStars: z.array(z.string()),
  }),
  fuqiReferences: z.array(z.object({
    star: z.string(),
    summary: z.string(),
    good: z.string(),
    bad: z.string(),
    timing: z.string(),
  })),
});

const CrossFlightItemSchema = z.object({
  siHua: z.enum(['禄', '权', '科', '忌']),
  star: z.string(),
  targetPalace: z.string(),
});

export const CompareChartsOutputSchema = z.object({
  relationType: z.enum(['marriage', 'business']),
  personA: PersonBriefSchema,
  personB: PersonBriefSchema,
  interactions: z.object({
    aFuqiMatchesBMing: z.array(z.string()),
    bFuqiMatchesAMing: z.array(z.string()),
    aNatalSiHuaIntoB: z.array(CrossFlightItemSchema),
    bNatalSiHuaIntoA: z.array(CrossFlightItemSchema),
  }),
  scoreCriteria: z.array(z.object({
    level: z.string(),
    description: z.string(),
  })),
});

export const ConvertCalendarInputSchema = z.object({
  mode: z
    .enum(['solar_to_lunar', 'lunar_to_solar', 'true_solar_time', 'lookup_city'])
    .describe('操作模式：solar_to_lunar / lunar_to_solar / true_solar_time / lookup_city'),
  year: z.number().int().min(1900).max(2050).optional().describe('年份（1900-2050）'),
  month: z.number().int().min(1).max(12).optional().describe('月份（1-12）'),
  day: z.number().int().min(1).max(31).optional().describe('日期（1-31）'),
  isLeapMonth: z.boolean().default(false).describe('是否農曆閏月（lunar_to_solar 用）'),
  clockHour: z.number().int().min(0).max(23).optional().describe('鐘錶小時 0-23（true_solar_time 用）'),
  clockMinute: z.number().int().min(0).max(59).default(0).describe('鐘錶分鐘 0-59'),
  city: z.string().min(1).max(40).optional().describe('城市名（用於 lookup_city 或自動查經度）'),
  longitude: z.number().min(-180).max(180).optional().describe('經度（東正西負）'),
  utcOffsetMinutes: z.number().int().min(-720).max(840).optional().describe('時區標準偏移分鐘（預設 480）'),
  lateZishi: z.enum(['next-day', 'current-day']).default('next-day').describe('晚子時換日規則'),
});

export const ConvertCalendarOutputSchema = z.object({
  mode: z.enum(['solar_to_lunar', 'lunar_to_solar', 'true_solar_time', 'lookup_city']),
  solarDate: z.string().optional(),
  lunar: z
    .object({
      year: z.number().int(),
      month: z.number().int(),
      day: z.number().int(),
      isLeapMonth: z.boolean(),
      leapMonthOfYear: z.number().int(),
      monthDayCount: z.number().int(),
      fourPillars: z.array(z.string()).optional(),
    })
    .optional(),
  chinaDst: z
    .object({
      inEffect: z.boolean(),
      yearRange: z.object({ start: z.string(), end: z.string() }).nullable(),
    })
    .optional(),
  trueSolar: z
    .object({
      corrected: z.boolean(),
      longitude: z.number().optional(),
      resolvedCity: z.string().optional(),
      trueSolarClock: z.string(),
      longitudeCorrectionMinutes: z.number(),
      equationOfTimeMinutes: z.number(),
      totalCorrectionMinutes: z.number(),
      branch: z.number().int(),
      branchName: z.string(),
      dayOffset: z.number().int(),
      effectiveSolarDate: z.string(),
    })
    .optional(),
  cities: z
    .array(z.object({
      province: z.string(),
      city: z.string(),
      longitude: z.number(),
    }))
    .optional(),
});

export const SearchClassicsInputSchema = z.object({
  mode: z
    .enum(['search', 'list_books', 'get_chapter', 'get_paragraph', 'star_marriage'])
    .default('search')
    .describe('模式：search（關鍵字檢索古籍與倪師知識）、list_books、get_chapter、get_paragraph、star_marriage'),
  query: z.string().min(1).max(80).optional().describe('檢索關鍵字（mode=search 時必填）'),
  scope: z
    .enum(['all', 'classics', 'nihai'])
    .default('all')
    .describe('檢索範圍：all（預設）、classics（古籍原典）、nihai（倪海廈三紀）'),
  bookSlug: z.string().optional().describe('古籍 slug（mode=get_chapter 用，可先用 list_books 查詢）'),
  chapterIndex: z.number().int().min(0).optional().describe('章節序號（從 0 起，mode=get_chapter 用）'),
  paragraphId: z.string().optional().describe('段落 ID（mode=get_paragraph 用）'),
  starName: z.string().optional().describe('主星名稱（mode=star_marriage 用，如「紫微」「太陰」）'),
  limit: z.number().int().min(1).max(25).default(10).describe('回傳筆數上限（預設 10，最大 25）'),
});

export const SearchClassicsOutputSchema = z.object({
  mode: z.enum(['search', 'list_books', 'get_chapter', 'get_paragraph', 'star_marriage']),
  books: z
    .array(z.object({
      slug: z.string(),
      title: z.string(),
      dynasty: z.string(),
      author: z.string(),
      chapterCount: z.number().int(),
      wordCount: z.number().int(),
    }))
    .optional(),
  chapter: z
    .object({
      bookSlug: z.string(),
      bookTitle: z.string(),
      chapterIndex: z.number().int(),
      chapterTitle: z.string(),
      totalParagraphs: z.number().int(),
      paragraphs: z.array(z.object({
        id: z.string(),
        text: z.string(),
        niNote: z.string().optional(),
      })),
    })
    .optional(),
  paragraph: z
    .object({
      bookSlug: z.string(),
      bookTitle: z.string(),
      chapterTitle: z.string(),
      id: z.string(),
      text: z.string(),
      translation: z.string().optional(),
      niNote: z.string().optional(),
    })
    .optional(),
  classicsHits: z
    .array(z.object({
      bookSlug: z.string(),
      bookTitle: z.string(),
      chapterTitle: z.string(),
      paragraphId: z.string(),
      excerpt: z.string(),
    }))
    .optional(),
  nihaiHits: z
    .array(z.object({
      category: z.string(),
      title: z.string(),
      summary: z.string(),
    }))
    .optional(),
  starMarriage: z
    .object({
      star: z.string(),
      summary: z.string(),
      good: z.string(),
      bad: z.string(),
      spouseTraits: z.string(),
      timing: z.string(),
      niQuote: z.string().optional(),
    })
    .optional(),
});
