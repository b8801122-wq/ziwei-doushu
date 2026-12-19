import {
  ALL_BOOKS,
  getChapter,
  getParagraphById,
  searchClassics,
} from '../../lib/classics';
import {
  DIJI_MODULES,
  FENGSHUI_ENTRIES,
  HEXAGRAMS,
  RENJI_MODULES,
  TIANJI_MODULES,
  TIANJI_QUOTES,
} from '../../lib/nihai';
import { STAR_IN_FUQI_GU } from '../../lib/ziwei/heming-knowledge';
import type { z } from 'zod';
import type { SearchClassicsInputSchema, SearchClassicsOutputSchema } from '../schemas';

export type SearchClassicsInput = z.infer<typeof SearchClassicsInputSchema>;
export type SearchClassicsOutput = z.infer<typeof SearchClassicsOutputSchema>;

const TRAD_STAR_MAP: Record<string, string> = {
  '紫微': '紫微',
  '天機': '天机',
  '太陽': '太阳',
  '武曲': '武曲',
  '天同': '天同',
  '廉貞': '廉贞',
  '天府': '天府',
  '太陰': '太阴',
  '貪狼': '贪狼',
  '巨門': '巨门',
  '天相': '天相',
  '天梁': '天梁',
  '七殺': '七杀',
  '破軍': '破军',
};

function stripHtmlTags(s: string): string {
  return s.replace(/<\/?mark>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function searchNihaiKnowledge(query: string, limit: number) {
  const q = query.trim().toLowerCase();
  const hits: Array<{ category: string; title: string; summary: string }> = [];

  const pushIfMatch = (category: string, title: string, summary: string) => {
    if (hits.length >= limit) return;
    if (title.toLowerCase().includes(q) || summary.toLowerCase().includes(q)) {
      hits.push({
        category,
        title,
        summary: summary.length > 180 ? `${summary.slice(0, 180)}…` : summary,
      });
    }
  };

  for (const mod of [...TIANJI_MODULES, ...RENJI_MODULES, ...DIJI_MODULES]) {
    pushIfMatch(`三纪·${mod.category}`, `${mod.name}（${mod.subtitle}）`, mod.description);
    for (const ch of mod.chapters) {
      pushIfMatch(`三纪·${mod.name}`, ch.title, `${ch.description} ${ch.keyPoints.join('；')}`);
    }
  }

  for (const hex of HEXAGRAMS) {
    pushIfMatch(
      '天纪·易经六十四卦',
      `第${hex.number}卦 ${hex.name}（${hex.composition}）`,
      `${hex.meaning}｜${hex.niInterpretation}`,
    );
  }

  for (const fs of FENGSHUI_ENTRIES) {
    pushIfMatch('天纪·堪舆', fs.title, `${fs.description} ${fs.keyPoints.join('；')}`);
  }

  for (const quote of TIANJI_QUOTES) {
    if (hits.length >= limit) break;
    if (quote.text.toLowerCase().includes(q) || quote.topic.toLowerCase().includes(q)) {
      hits.push({
        category: `天纪·倪师语录（${quote.topic}）`,
        title: quote.topic,
        summary: quote.text,
      });
    }
  }

  return hits;
}

export function runSearchClassics(input: SearchClassicsInput): SearchClassicsOutput {
  if (input.mode === 'list_books') {
    return {
      mode: 'list_books',
      books: ALL_BOOKS.map((book) => ({
        slug: book.slug,
        title: book.title,
        dynasty: book.dynasty,
        author: book.author,
        chapterCount: book.chapters.length,
        wordCount: book.wordCount,
      })),
    };
  }

  if (input.mode === 'get_chapter') {
    if (!input.bookSlug || input.chapterIndex === undefined) {
      throw new RangeError('mode="get_chapter" 時必須提供 bookSlug 與 chapterIndex。');
    }
    const found = getChapter(input.bookSlug, input.chapterIndex);
    if (!found) {
      throw new RangeError(`找不到古籍章節：bookSlug=${input.bookSlug}, chapterIndex=${input.chapterIndex}。`);
    }
    return {
      mode: 'get_chapter',
      chapter: {
        bookSlug: found.book.slug,
        bookTitle: found.book.title,
        chapterIndex: found.chapterIdx,
        chapterTitle: found.chapter.title,
        totalParagraphs: found.chapter.paragraphs.length,
        paragraphs: found.chapter.paragraphs.slice(0, input.limit).map((p) => ({
          id: p.id,
          text: p.text,
          ...(p.niNote ? { niNote: p.niNote } : {}),
        })),
      },
    };
  }

  if (input.mode === 'get_paragraph') {
    if (!input.paragraphId) {
      throw new RangeError('mode="get_paragraph" 時必須提供 paragraphId。');
    }
    const found = getParagraphById(input.paragraphId);
    if (!found) {
      throw new RangeError(`找不到古籍段落：${input.paragraphId}。`);
    }
    return {
      mode: 'get_paragraph',
      paragraph: {
        bookSlug: found.book.slug,
        bookTitle: found.book.title,
        chapterTitle: found.chapter.title,
        id: found.paragraph.id,
        text: found.paragraph.text,
        ...(found.paragraph.translation ? { translation: found.paragraph.translation } : {}),
        ...(found.paragraph.niNote ? { niNote: found.paragraph.niNote } : {}),
      },
    };
  }

  if (input.mode === 'star_marriage') {
    if (!input.starName) {
      throw new RangeError('mode="star_marriage" 時必須提供 starName（十四主星之一）。');
    }
    const normalized = TRAD_STAR_MAP[input.starName.trim()] ?? input.starName.trim();
    const entry = STAR_IN_FUQI_GU[normalized];
    if (!entry) {
      throw new RangeError(
        `查無主星「${input.starName}」的夫妻宮斷語。支援十四主星：${Object.keys(STAR_IN_FUQI_GU).join('、')}。`,
      );
    }
    return {
      mode: 'star_marriage',
      starMarriage: {
        star: normalized,
        summary: entry.summary,
        good: entry.good,
        bad: entry.bad,
        spouseTraits: entry.spouse_traits,
        timing: entry.timing,
        ...(entry.ni_quote ? { niQuote: entry.ni_quote } : {}),
      },
    };
  }

  // mode === 'search'
  if (!input.query) {
    throw new RangeError('mode="search" 時必須提供 query 檢索關鍵字。');
  }

  const classicsHits = input.scope === 'nihai'
    ? undefined
    : searchClassics(input.query, input.limit).map((hit) => ({
        bookSlug: hit.bookSlug,
        bookTitle: hit.bookTitle,
        chapterTitle: hit.chapterTitle,
        paragraphId: hit.paragraphId,
        excerpt: stripHtmlTags(hit.snippet),
      }));

  const nihaiHits = input.scope === 'classics'
    ? undefined
    : searchNihaiKnowledge(input.query, input.limit);

  return {
    mode: 'search',
    ...(classicsHits ? { classicsHits } : {}),
    ...(nihaiHits ? { nihaiHits } : {}),
  };
}
