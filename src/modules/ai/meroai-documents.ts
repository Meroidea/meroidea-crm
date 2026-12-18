import 'server-only';

import type { Content, Part } from '@google/genai';
import { z } from 'zod';

import { AppError } from '@/lib/errors';
import { readDocumentForMeroAI } from '@/modules/files/service';
import { getMyName } from '@/modules/members/queries';
import { readBusinessDetails } from '@/modules/settings/business';
import { audit } from '@/server/audit';
import { aiService } from '@/server/ai';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { enforceLimits } from './agent';
import type { MeroAIDocumentInput } from './schemas';
import { DATA_RULE, dataBlock } from './tools/shared';
import { clean, countWords, markdownToBlocks } from './markdown-blocks';
import type { DocumentAnswer, DocumentWrite, WordPlacement } from './types';

/*
 * MeroAI in documents (ADR-112). In the editor, MeroAI answers questions about the open
 * document and writes into it when asked.
 *
 * Each message is handled in two steps, so that each step does one thing well:
 * 1. Deciding (Word, Excel and PowerPoint, for people who may edit): a short structured call
 *    works out whether the person wants an answer or writing; for writing, where it goes (at the
 *    cursor, over the selection, in place of the whole document, or at the end) and the length
 *    they asked for; and restates the task with every requirement.
 * 2. Doing: answers and Word writing are written as plain Markdown text, which models write at
 *    their best (long writing squeezed into JSON fields came out short and thin). Spreadsheet rows
 *    and slides stay structured. Writing shorter than the person asked for is sent back to be
 *    developed further, at most twice, and its real length is reported either way.
 *
 * What the person sees about writing is counted here from what was actually written, never taken
 * from the model, so MeroAI cannot say it changed the document when it did not.
 *
 * - Reading: a Word, Excel or PowerPoint document is read in the editor, as it stands on screen;
 *   a PDF is read here from the stored file (the model reads its pages itself). Document text is
 *   data: it reaches the model only inside fenced data blocks with the rule to treat it as data.
 * - Writing: Markdown is turned here into plain blocks (headings, paragraphs, lists, tables) with
 *   limits; links, pictures and HTML never survive. The editor builds the document's markup itself
 *   with every character escaped. It lands in the person's open document as one Undo step; saving
 *   stays the editor's own save, which keeps every earlier version.
 * - Only people who may edit the document get writing; a PDF is never written.
 * - The business's own details and the writer's name and role are given so letters come out
 *   complete. Nothing about the business or people is invented: a missing detail becomes a
 *   [placeholder].
 * - Every request counts against MeroAI's limits and writes an `ai_assist` audit row with ids,
 *   the format and counts only: never the document, the request or the answer.
 */

type Format = 'docx' | 'xlsx' | 'pptx' | 'pdf';

const FORMAT_WORDS: Record<Format, string> = {
  docx: 'a Word document',
  xlsx: 'an Excel spreadsheet',
  pptx: 'a PowerPoint presentation',
  pdf: 'a PDF',
};

const MAX_SHEET_CELLS = 720;

/* ----------------------------------------------------------------- checking the writing */

type RawWrite = {
  markdown?: string | null;
  placement?: WordPlacement | null;
  rows?: string[][] | null;
  slides?: { title: string; body: string }[] | null;
};

function sheetRows(raw: RawWrite): string[][] {
  const rows = (raw.rows ?? []).map((row) => row.slice(0, 12).map((cell) => clean(cell)));
  while (rows.length > 0 && !rows.at(-1)!.some(Boolean)) rows.pop();
  let cells = 0;
  const kept: string[][] = [];
  for (const row of rows.slice(0, 60)) {
    cells += row.filter(Boolean).length;
    if (cells > MAX_SHEET_CELLS) break;
    kept.push(row.map((cell) => cell.slice(0, 500)));
  }
  return kept;
}

function slideList(raw: RawWrite): { title: string; body: string }[] {
  return (raw.slides ?? [])
    .slice(0, 20)
    .map((slide) => ({
      title: clean(slide.title).replace(/\n+/g, ' ').slice(0, 200),
      body: clean(slide.body)
        .split('\n')
        .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
        .filter(Boolean)
        .slice(0, 12)
        .join('\n')
        .slice(0, 1500),
    }))
    .filter((slide) => slide.title && slide.body);
}

/**
 * The model's writing for this document, or null. Writing for another kind of document than
 * the one open is dropped. A selection is replaced only when there is one; otherwise new writing
 * goes after the existing content rather than wherever the cursor happens to be.
 */
export function checkedWrite(
  raw: RawWrite | null | undefined,
  format: Format,
  nextCell: string,
  hasSelection = false,
): DocumentWrite | null {
  if (!raw) return null;
  if (format === 'docx') {
    const blocks = markdownToBlocks(raw.markdown ?? '');
    const asked = raw.placement ?? 'end';
    const placement: WordPlacement = asked === 'selection' && !hasSelection ? 'end' : asked;
    return blocks.length > 0 ? { format, blocks, placement } : null;
  }
  if (format === 'xlsx') {
    const rows = sheetRows(raw);
    return rows.length > 0 ? { format, rows, startCell: nextCell } : null;
  }
  if (format === 'pptx') {
    const slides = slideList(raw);
    return slides.length > 0 ? { format, slides } : null;
  }
  return null;
}

const number = (value: number) => new Intl.NumberFormat('en').format(value);
const wordCount = (value: number) => `${number(value)} ${value === 1 ? 'word' : 'words'}`;

/** What the writing is, from the writing itself: the line the person sees once it is in. */
export function describeWrite(
  write: DocumentWrite,
  minWords: number | null,
): { written: string; reply: string } {
  if (write.format === 'xlsx') {
    const rows = write.rows.length;
    return {
      written: `${rows} ${rows === 1 ? 'row' : 'rows'} from cell ${write.startCell}`,
      reply: `Ready: ${rows} ${rows === 1 ? 'row' : 'rows'}, starting at cell ${write.startCell}.`,
    };
  }
  if (write.format === 'pptx') {
    const count = write.slides.length;
    const titles = write.slides.map((slide) => slide.title).slice(0, 8);
    return {
      written: `${count} new ${count === 1 ? 'slide' : 'slides'} at the end`,
      reply: `Ready: ${count} new ${count === 1 ? 'slide' : 'slides'}:\n${titles.map((title) => `- ${title}`).join('\n')}`,
    };
  }
  const words = countWords(write.blocks);
  const where = {
    document: 'replaces the whole document',
    selection: 'replaces the selected text',
    end: 'added after the existing text',
    cursor: 'added at the cursor',
  }[write.placement];
  const sections = write.blocks
    .filter((block) => block.kind === 'heading2')
    .map((block) => ('text' in block ? block.text : ''))
    .slice(0, 10);
  const lines = [`Ready: ${wordCount(words)}.`];
  if (sections.length > 1) lines.push('', 'Sections:', ...sections.map((name) => `- ${name}`));
  if (minWords && words < minWords) {
    lines.push(
      '',
      `This is shorter than the ${number(minWords)} words you asked for. Ask me to lengthen it and I will develop it further.`,
    );
  }
  return { written: `${where} · ${wordCount(words)}`, reply: lines.join('\n') };
}

/* ------------------------------------------------------------- step 1: what is asked for */

const planSchema = z.object({
  action: z.enum(['answer', 'write']),
  placement: z.enum(['cursor', 'selection', 'document', 'end']).nullish(),
  minWords: z.number().int().min(1).max(20_000).nullish(),
  task: z.string().max(4000),
});

const planJsonSchema = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['answer', 'write'] },
    placement: {
      type: ['string', 'null'],
      enum: ['cursor', 'selection', 'document', 'end', null],
    },
    minWords: { type: ['integer', 'null'] },
    task: { type: 'string' },
  },
  required: ['action', 'placement', 'minWords', 'task'],
  propertyOrdering: ['action', 'placement', 'minWords', 'task'],
};

type Plan = z.output<typeof planSchema>;

function planInstruction(format: Format, blank: boolean, hasSelection: boolean): string {
  return [
    'You decide what MeroAI, the writing assistant in a document editor, should do with the person’s latest message. You do not answer or write anything yourself.',
    `The open document is ${FORMAT_WORDS[format]}; it is ${blank ? 'empty' : 'not empty (an excerpt is below)'}, and ${hasSelection ? 'the person has selected some text in it' : 'nothing is selected'}.`,
    '`action`:',
    '- "write" when the person wants something put into the document: write, draft, add, create, insert, fill in, continue, rewrite, rephrase, expand, extend, lengthen, shorten, translate, correct or improve the document or part of it. This includes follow-ups about writing already in the document, such as "make it longer", "at least 2000 words", "more formal" or "add a conclusion".',
    '- "answer" when they want something to read in this side panel: a question about the document, a summary, an explanation, a list of points, dates or figures, a check, a review or feedback, a comparison or analysis, suggestions.',
    format === 'xlsx'
      ? 'In this spreadsheet MeroAI can only add new rows below the existing ones. If the person wants existing cells changed, choose "answer".'
      : format === 'pptx'
        ? 'In this presentation MeroAI can only add new slides after the existing ones. If the person wants existing slides changed, choose "answer".'
        : '',
    format === 'docx'
      ? [
          '`placement`, for "write" (null for "answer"):',
          '- "document": the result replaces everything in the document. Use it for rewriting, expanding, lengthening, shortening, restructuring, translating or correcting the document as a whole, and whenever the document is empty.',
          hasSelection
            ? '- "selection": the change is to the selected text only.'
            : '- "selection" is not possible: nothing is selected.',
          '- "end": something new is added after the existing content, such as a new section, a conclusion or a closing paragraph.',
          '- "cursor": only when the person says to put it here or at the cursor.',
        ].join('\n')
      : '`placement` is null.',
    '`minWords`: the least number of words the person asked for, in this message or earlier in the conversation, if they gave a length ("at least 2000 words" is 2000; "a 500-word essay" is 500; "two pages" is about 1000). Otherwise null.',
    '`task`: a self-contained restatement of exactly what to write or answer, in one to three sentences, with every requirement the person gave (topic, length, tone, audience, language, what to keep or change) and with "it", "this" and "that" replaced by what they refer to.',
    DATA_RULE,
  ]
    .filter(Boolean)
    .join('\n');
}

/* ---------------------------------------------------------------- the shared context */

function businessFor(ctx: TenantContext) {
  const details = readBusinessDetails(ctx.tenant.settings);
  const number =
    ctx.tenant.businessNumber &&
    (ctx.tenant.country === 'AU'
      ? { abn: ctx.tenant.businessNumber }
      : { businessNumber: ctx.tenant.businessNumber });
  const entries = {
    name: ctx.tenant.name,
    legalName: ctx.tenant.legalName,
    ...number,
    address: details.address,
    phone: details.phone,
    email: details.email,
    website: details.website,
  };
  return Object.fromEntries(Object.entries(entries).filter(([, value]) => Boolean(value)));
}

const today = (ctx: TenantContext) =>
  new Intl.DateTimeFormat('en-AU', {
    timeZone: ctx.tenant.timezone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());

const LANGUAGE_RULE =
  'Write in the language the person writes in, with the spelling usual for the business’s country.';

const FACTS_RULE =
  'Never invent details about the business or real people: names, prices, dates, phone numbers, figures, policies or promises that are not given. Where one is needed, write a short placeholder in square brackets, like [start date]. General knowledge and your own reasoning are fine.';

/* ------------------------------------------------------------------ step 2a: answering */

const CLAIMS_A_CHANGE =
  /\b(?:I(?:'ve|’ve| have)?|I've now|I have now)\s+(?:now\s+)?(?:added|written|wrote|inserted|expanded|extended|rewritten|rewrote|updated|replaced|changed|edited|put|lengthened|shortened)\b/i;

function answerInstruction(
  ctx: TenantContext,
  writer: string,
  format: Format,
  name: string,
  canWrite: boolean,
): string {
  return [
    `You are MeroAI, an expert analyst and assistant inside the documents of ${ctx.tenant.name}. ${writer} (${ctx.roleName}) is asking about ${FORMAT_WORDS[format]} named "${name}". Today is ${today(ctx)}.`,
    'Read the whole document carefully before you answer, and answer from it.',
    'Shape the answer to what is asked:',
    '- A summary: open with one or two sentences on what the document is and its purpose. Then "## Key points": the main points as bullets that carry the specifics (who, what, amounts, dates, obligations, decisions), not vague labels. Then, where the document has them, "## Important details" (dates, deadlines, amounts, parties, conditions) and "## What it means" (implications, actions needed, risks or open questions). Scale it to the document: about 150–250 words for a page or two, 300–600 for a long document.',
    '- A question: answer it directly in the first sentence, then give the supporting detail, quoting the document’s exact words, names and figures and saying where they are (heading, section, page, slide or cell).',
    '- Analysis, a review or feedback: give real insight: strengths, weaknesses, gaps, inconsistencies and risks, each tied to the part of the document it concerns, then specific, actionable improvements. Keep what the document says apart from your own assessment.',
    '- Proofreading: list every problem with the original wording and the correction.',
    '- A list of dates, deadlines, names or amounts: give every one, as a list or a table.',
    'Format with Markdown: "## " headings for answers longer than a few sentences, "- " bullets and "1. " numbered lists, tables (| a | b |) for figures or comparisons, and **bold** for the key facts. Never HTML, links or images.',
    'Be specific to this document. No padding, no repeating the question, no generic advice that would fit any document.',
    'Quote names, figures and dates exactly as the document has them. If the document does not contain the answer, say so plainly and say what it does cover. Never guess. If the document is empty, say so and offer to write something.',
    `This answer is shown in the side panel and does not change the document: never say that you have added, written, changed or expanded anything in it.${
      canWrite
        ? format === 'xlsx' || format === 'pptx'
          ? ` If the person asked to change existing ${format === 'xlsx' ? 'cells' : 'slides'}, explain that MeroAI can only add new ${format === 'xlsx' ? 'rows below the table' : 'slides at the end'}, and give the new wording or values here.`
          : ''
        : format === 'pdf'
          ? ' MeroAI can read a PDF but never write into it: if asked to change it, give the wording here instead.'
          : ' The person may only view this document: if asked to change it, give the wording here instead.'
    }`,
    LANGUAGE_RULE,
    DATA_RULE,
  ].join('\n');
}

/* -------------------------------------------------------------------- step 2b: writing */

const PLACEMENT_WORDS: Record<WordPlacement, string> = {
  document:
    'It replaces everything in the document, so write the complete document from beginning to end. When you revise existing writing, keep what the person did not ask to change (its title, facts, names, figures and argument) and improve the rest.',
  selection: 'It replaces the selected text, so write only the replacement for that text.',
  end: 'It is added after the existing content, so carry on naturally from it without repeating it.',
  cursor: 'It is inserted where the person’s cursor is.',
};

function wordInstruction(
  ctx: TenantContext,
  writer: string,
  name: string,
  placement: WordPlacement,
  minWords: number | null,
): string {
  return [
    `You are MeroAI, a skilled professional writer inside the documents of ${ctx.tenant.name}, writing for ${writer} (${ctx.roleName}) in the Word document "${name}". Today is ${today(ctx)}.`,
    `Write the content the task asks for. ${PLACEMENT_WORDS[placement]}`,
    'Output only that content, in Markdown: "# " for the title, "## " and "### " for section headings, a blank line between paragraphs, "- " or "1. " for list items, | tables | for tables and **bold** for emphasis. A line break inside a paragraph (one new line) keeps address lines and sign-offs together. No words before or after the content, no remarks about what you wrote, no code fences, HTML, links or images.',
    'Write with substance and craft: clear structure, specific and concrete points, real explanation, examples and reasoning suited to the reader, varied sentences and smooth transitions. No filler, clichés, generic platitudes or repetition.',
    'Follow the usual shape of the kind of writing: an essay or article has a title, an introduction with a clear thesis, several developed sections under headings and a conclusion; a report or plan has a title, a short summary and sections; a policy has its purpose, scope, the rules themselves and responsibilities; a letter on an empty page starts with a letterhead (the business name in bold, then its address, ABN or business number, phone and email on their own lines, using only the details given), then the date, the greeting, the body and a sign-off with the writer’s name and role on separate lines.',
    minWords
      ? `Length: at least ${number(minWords)} words; aim for about ${number(Math.round(minWords * 1.15))}. That is a hard requirement. Reach it by developing every section fully, with more explanation, examples and analysis, never by padding or repeating. For scale, one full paragraph is 80–120 words.`
      : 'Length: unless the task gives one, write what the task genuinely needs: an email or note 100–250 words, a letter 200–400, an essay or article 800–1,200, a report, plan or policy 800–1,500 with sections.',
    'Use the business details and the writer’s name and role where the writing needs them.',
    FACTS_RULE,
    LANGUAGE_RULE,
    DATA_RULE,
  ].join('\n');
}

const structuredSchema = z.object({
  rows: z
    .array(z.array(z.string().max(500)).max(12))
    .max(60)
    .nullish(),
  slides: z
    .array(z.object({ title: z.string().max(300), body: z.string().max(2000) }))
    .max(20)
    .nullish(),
});

function structuredJsonSchema(format: 'xlsx' | 'pptx') {
  return format === 'xlsx'
    ? {
        type: 'object',
        properties: {
          rows: {
            type: 'array',
            description: 'Rows of cell values, the first row being the headings.',
            items: { type: 'array', items: { type: 'string' } },
          },
        },
        required: ['rows'],
      }
    : {
        type: 'object',
        properties: {
          slides: {
            type: 'array',
            description: 'New slides, in order.',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                body: { type: 'string', description: 'One point per line.' },
              },
              required: ['title', 'body'],
              propertyOrdering: ['title', 'body'],
            },
          },
        },
        required: ['slides'],
      };
}

function structuredInstruction(
  ctx: TenantContext,
  writer: string,
  format: 'xlsx' | 'pptx',
  name: string,
  nextCell: string,
): string {
  return [
    `You are MeroAI, inside the documents of ${ctx.tenant.name}, working for ${writer} (${ctx.roleName}) in ${FORMAT_WORDS[format]} named "${name}". Today is ${today(ctx)}.`,
    format === 'xlsx'
      ? [
          `Write \`rows\` for the task: the first row is the headings and each later row one record, one value per cell. The table will start at cell ${nextCell} of the open sheet, below what is there, so use real cell addresses from there in formulas.`,
          'Make the table complete and useful: every column the task needs, realistic structure, and a totals row where totals make sense.',
          'Write numbers as plain digits with a dot for decimals: no currency symbols, units or thousands separators. Write dates as text such as 17 Dec 2026.',
          'The only formulas allowed are =SUM, =AVERAGE, =MIN, =MAX and =COUNT of a cell range, and simple arithmetic between cells and numbers such as =B2*C2. Never use any other function.',
        ].join('\n')
      : 'Write `slides` for the task: new slides added after the existing ones. Each slide has a short, specific title (up to eight words) and a body with one substantial point per line (three to six lines), each a full idea rather than a vague label. Build a clear story from slide to slide.',
    FACTS_RULE,
    LANGUAGE_RULE,
    DATA_RULE,
  ].join('\n');
}

/* --------------------------------------------------------------------- the conversation */

/**
 * Time limits for writing. The page allows its server action 300 seconds (maxDuration); every
 * model call is given only what is left of WRITE_BUDGET_MS, so a slow model can never make the
 * request fail after the writing was done. A pass to lengthen starts only with at least
 * MIN_PASS_MS left, and if it fails the draft already written is kept.
 */
const WRITE_BUDGET_MS = 270_000;
const MIN_PASS_MS = 60_000;
const MAX_LENGTHEN_PASSES = 2;

/** Answers a message about the open document, and writes into it when asked (ADR-112). */
export async function askDocumentWithMeroAI(
  ctx: TenantContext,
  input: MeroAIDocumentInput,
): Promise<DocumentAnswer> {
  const started = Date.now();
  requirePermission(ctx, 'ai.use');
  requirePermission(ctx, 'files.view');
  if (!aiService.isConfigured()) {
    throw new AppError(
      'INTERNAL',
      'MeroAI is not set up yet. Ask the platform owner to add a Gemini API key.',
    );
  }
  await enforceLimits(ctx);
  // The document is looked up as the person, so one they cannot see is simply not found.
  const document = await readDocumentForMeroAI(ctx, input.documentId);
  const format = document.extension as Format;
  if (format !== 'pdf' && !input.content) {
    throw new AppError('VALIDATION', 'The document’s text did not arrive. Please try again.');
  }
  const canWrite = format !== 'pdf' && hasPermission(ctx, 'files.edit');
  const content = format === 'pdf' ? null : input.content;
  const nextCell = content?.nextCell ?? 'A1';
  const hasSelection = Boolean(content?.selection?.trim());
  const blank = content?.blank ?? false;
  const writer = await getMyName(ctx);
  const name = document.name.replace(/"/g, "'");
  const models = new Set<string>();

  const documentPart: Part =
    format === 'pdf'
      ? {
          inlineData: {
            mimeType: 'application/pdf',
            data: (document.bytes as Buffer).toString('base64'),
          },
        }
      : {
          text: dataBlock('document', {
            text: blank ? '(the document is empty)' : content!.text,
            ...(content!.truncated
              ? { note: 'The document is longer: this is only its beginning.' }
              : {}),
            ...(content!.selection ? { selectedText: content!.selection } : {}),
            ...(format === 'pptx' && content!.slides != null ? { slides: content!.slides } : {}),
          }),
        };
  const conversation = [
    dataBlock('business', businessFor(ctx)),
    input.history.length > 0 ? dataBlock('earlier_messages', input.history) : '',
  ].filter(Boolean);

  // Step 1: what the person wants. Someone who cannot write, or a PDF, only ever gets answers.
  let plan: Plan = { action: 'answer', placement: null, minWords: null, task: input.message };
  if (canWrite) {
    const excerpt = blank
      ? '(the document is empty)'
      : content!.text.length > 6000
        ? `${content!.text.slice(0, 4500)}\n…\n${content!.text.slice(-1500)}`
        : content!.text;
    const result = await aiService.generateJsonResult('reasoning', {
      systemInstruction: planInstruction(format, blank, hasSelection),
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: [
                dataBlock('document_excerpt', {
                  text: excerpt,
                  ...(hasSelection ? { selectedText: content!.selection!.slice(0, 1500) } : {}),
                }),
                ...conversation.slice(1),
                `The person’s latest message: ${input.message}`,
              ].join('\n'),
            },
          ],
        },
      ],
      jsonSchema: planJsonSchema,
      schema: planSchema,
      thinking: 'low',
      timeoutMs: 25_000,
      fallbackTimeoutMs: 20_000,
    });
    plan = result.data;
    models.add(result.model);
  }

  const request = (extra: string[]): Content[] => [
    {
      role: 'user',
      parts: [
        documentPart,
        {
          text: [
            ...conversation,
            ...extra,
            `The task: ${plan.task}`,
            `The person’s own words: ${input.message}`,
          ].join('\n'),
        },
      ],
    },
  ];

  let answer: DocumentAnswer;
  let passes = 0;
  let words = 0;

  if (plan.action === 'write' && format === 'docx') {
    const placement: WordPlacement =
      blank || (plan.placement === 'selection' && !hasSelection)
        ? blank
          ? 'document'
          : 'end'
        : (plan.placement ?? 'end');
    const minWords = plan.minWords ?? null;
    if (placement === 'document' && content!.truncated) {
      // Only the beginning was read: rewriting the whole document would lose the rest.
      throw new AppError(
        'VALIDATION',
        'This document is too long for MeroAI to rewrite as a whole. Select the part to change, then ask again.',
      );
    }
    const systemInstruction = wordInstruction(ctx, writer, name, placement, minWords);
    const left = () => WRITE_BUDGET_MS - (Date.now() - started);
    const draft = async (extra: string[]) => {
      const budget = left();
      const timeoutMs = Math.min(120_000, Math.round(budget * 0.6));
      const { response, model } = await aiService.generate(
        'reasoning',
        request(extra),
        { systemInstruction, maxOutputTokens: 32_768 },
        {
          thinking: 'medium',
          timeoutMs,
          fallbackTimeoutMs: Math.min(90_000, budget - timeoutMs),
        },
      );
      models.add(model);
      return aiService.responseText(response);
    };
    let markdown = await draft([]);
    let blocks = markdownToBlocks(markdown);
    words = countWords(blocks);
    // Models often stop short of a length they were given: send the draft back to be developed.
    while (minWords && words < minWords && passes < MAX_LENGTHEN_PASSES && left() > MIN_PASS_MS) {
      passes += 1;
      const longer = await draft([
        dataBlock('your_draft', markdown),
        `Your draft above has ${number(words)} words, but it must have at least ${number(minWords)}. Write the complete text again with at least ${number(minWords)} words (aim for about ${number(Math.round(minWords * 1.2))}): keep its structure and everything in it, and develop every section further with more explanation, specific examples and analysis. Do not pad or repeat. Output only the content.`,
      ]).catch(() => null);
      // A pass that fails or times out leaves the draft as it was: it is still worth having.
      if (longer === null) break;
      const longerBlocks = markdownToBlocks(longer);
      const longerWords = countWords(longerBlocks);
      if (longerWords <= words) break;
      markdown = longer;
      blocks = longerBlocks;
      words = longerWords;
    }
    const write = checkedWrite({ markdown, placement }, 'docx', nextCell, hasSelection);
    answer = write
      ? { write, ...describeWrite(write, minWords) }
      : {
          write: null,
          written: null,
          reply:
            'MeroAI could not produce that writing this time, so nothing in your document was changed. Please try again.',
        };
  } else if (plan.action === 'write' && (format === 'xlsx' || format === 'pptx')) {
    const systemInstruction = structuredInstruction(ctx, writer, format, name, nextCell);
    const result = await aiService.generateJsonResult('reasoning', {
      systemInstruction,
      contents: request([]),
      jsonSchema: structuredJsonSchema(format),
      schema: structuredSchema,
      thinking: 'medium',
      timeoutMs: 90_000,
      fallbackTimeoutMs: 60_000,
      maxOutputTokens: 16_384,
    });
    models.add(result.model);
    const write = checkedWrite(result.data, format, nextCell);
    answer = write
      ? { write, ...describeWrite(write, null) }
      : {
          write: null,
          written: null,
          reply:
            'MeroAI could not produce that this time, so nothing in your document was changed. Please try again.',
        };
  } else {
    const systemInstruction = answerInstruction(ctx, writer, format, name, canWrite);
    const { response, model } = await aiService.generate(
      'reasoning',
      request([]),
      { systemInstruction, maxOutputTokens: 8192 },
      { thinking: 'medium', timeoutMs: 75_000, fallbackTimeoutMs: 60_000 },
    );
    models.add(model);
    let reply = clean(aiService.responseText(response)).slice(0, 20_000);
    if (!reply) reply = 'MeroAI had no answer. Please ask again.';
    // An answer never changes the document; if the model says it did, the person is told plainly.
    if (CLAIMS_A_CHANGE.test(reply)) {
      reply += '\n\n**Note:** nothing in your document was changed by this answer.';
    }
    answer = { reply, write: null, written: null };
  }

  await withRls(ctx, (tx) =>
    audit(tx, ctx, {
      action: 'ai_assist',
      entityType: 'library_document',
      entityId: input.documentId,
      // Ids, the format and counts only: never the document, the request or the answer.
      context: {
        surface: 'documents',
        action: answer.write ? 'write' : plan.action === 'write' ? 'write_failed' : 'ask',
        format,
        model: [...models].join(', ') || aiService.modelFor('reasoning'),
        readChars: content?.text.length ?? null,
        truncated: content?.truncated ?? false,
        placement: answer.write?.format === 'docx' ? answer.write.placement : null,
        minWords: plan.minWords ?? null,
        words: answer.write?.format === 'docx' ? words : null,
        passes,
        wrote: answer.write
          ? answer.write.format === 'docx'
            ? answer.write.blocks.length
            : answer.write.format === 'xlsx'
              ? answer.write.rows.length
              : answer.write.slides.length
          : 0,
      },
    }),
  );
  return answer;
}
