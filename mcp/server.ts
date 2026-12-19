import { McpServer } from '@modelcontextprotocol/server';
import {
  AnalyzePatternsInputSchema,
  AnalyzePatternsOutputSchema,
  CompareChartsInputSchema,
  CompareChartsOutputSchema,
  ConvertCalendarInputSchema,
  ConvertCalendarOutputSchema,
  GenerateChartInputSchema,
  GenerateChartOutputSchema,
  QueryYunxianInputSchema,
  QueryYunxianOutputSchema,
  SearchClassicsInputSchema,
  SearchClassicsOutputSchema,
} from './schemas';
import { runConvertCalendar } from './tools/calendar';
import { runGenerateChart } from './tools/chart';
import { runSearchClassics } from './tools/classics';
import { runCompareCharts } from './tools/heming';
import { runAnalyzePatterns } from './tools/patterns';
import { runQueryYunxian } from './tools/yunxian';

export const MCP_SERVER_NAME = 'ziwei-doushu-mcp';
export const MCP_SERVER_VERSION = '1.0.0';

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function okToolResult<T extends Record<string, unknown>>(result: T) {
  return {
    structuredContent: result,
    content: [{ type: 'text' as const, text: JSON.stringify(result) }],
  };
}

function errorToolResult(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify({ error: message }) }],
  };
}

/**
 * Factory creating a fresh stateless McpServer per request for Cloudflare Workers.
 */
export function createZiweiMcpServer(): McpServer {
  const server = new McpServer({
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
  });

  server.registerTool(
    'ziwei_generate_chart',
    {
      title: '紫微斗數排盤',
      description: '依出生日期、性別與時辰/鐘點排算紫微斗數命盤，支援農曆、城市真太陽時與夏令時調整，回傳十二宮星曜、四化、借星與大限。',
      inputSchema: GenerateChartInputSchema,
      outputSchema: GenerateChartOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okToolResult(runGenerateChart(args));
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  server.registerTool(
    'ziwei_analyze_patterns',
    {
      title: '紫微格局識別',
      description: '分析命盤正格與《紫微斗數全書》定貴、定富、定貧、定雜嚴格判格，回傳命格分級、條件與古籍出處。',
      inputSchema: AnalyzePatternsInputSchema,
      outputSchema: AnalyzePatternsOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okToolResult(runAnalyzePatterns(args));
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  server.registerTool(
    'ziwei_query_yunxian',
    {
      title: '運限與四化查詢',
      description: '查詢指定流年（可選流月、流日、流時）之虛歲、大限或童限、流年命宮，以及本命／大限／流年／流月／流日／流時四化落宮。',
      inputSchema: QueryYunxianInputSchema,
      outputSchema: QueryYunxianOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okToolResult(runQueryYunxian(args));
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  server.registerTool(
    'ziwei_compare_charts',
    {
      title: '雙人合盤對照',
      description: '對照雙方命宮、夫妻宮、福德宮與官祿宮星曜，計算夫妻宮與對方命宮對應、雙向本命四化飛入宮位及斷語參考。',
      inputSchema: CompareChartsInputSchema,
      outputSchema: CompareChartsOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okToolResult(runCompareCharts(args));
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  server.registerTool(
    'ziwei_convert_calendar',
    {
      title: '曆法與真太陽時工具',
      description: '執行公曆⇄農曆換算、閏月與中國夏令時判斷、城市經度查詢及地方真太陽時計算。',
      inputSchema: ConvertCalendarInputSchema,
      outputSchema: ConvertCalendarOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okToolResult(runConvertCalendar(args));
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  server.registerTool(
    'ziwei_search_classics',
    {
      title: '古籍與倪師知識檢索',
      description: '檢索《骨髓賦》《紫微斗數全集》《紫微斗數全書》、倪海廈三紀條目與十四主星夫妻宮斷語。',
      inputSchema: SearchClassicsInputSchema,
      outputSchema: SearchClassicsOutputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        return okToolResult(runSearchClassics(args));
      } catch (error) {
        return errorToolResult(error);
      }
    },
  );

  return server;
}
