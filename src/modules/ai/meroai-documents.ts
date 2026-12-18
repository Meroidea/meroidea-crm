import 'server-only';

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
import type { DocumentAnswer, DocumentWordBlock, DocumentWrite } from './types';

/*
 * MeroAI in documents (ADR-112). In the editor, MeroAI answers questions about the open
 * document and writes into it when asked.
 *
 * - Reading: a Word, Excel or PowerPoint document is read in the editor, as it stands on screen;
 *   a PDF is read here from the stored file (the model reads its pages itself). Document text is
 *   data: it reaches the model only inside fenced data blocks with the rule to treat it as data.
 * - Writing: the model returns plain structured text (headings, paragraphs, lists, tables,
 *   cells, slides), checked here against limits and the document's format. The editor builds the
 *   document's markup itself with every character escaped, so writing can never carry a link,
 *   a picture or a script. It lands in the person's open document, at their request, as one
 *   Undo step; saving stays the editor's own save, which keeps every earlier version.
 * - Only people who may edit the document get writing; a PDF is never written.
 * - The business's own details (name, ABN, address, contact details) and the writer's name and
 *   role are given so letters come out complete. Nothing is invented: a missing detail becomes
 *   a [placeholder].
 * - Every request counts against MeroAI's limits and writes an `ai_assist` audit row with ids,
 *   the format and counts only: never the document, the request or the answer.
 */

const FORMAT_WORDS = {
  docx: 'a Word document',
  xlsx: 'an Excel spreadsheet',
  pptx: 'a PowerPoint presentation',
  pdf: 'a PDF',
} as const;

/* -------------------------------------------------------------- what the model may send */

const WORD_KINDS = [
  'heading1',
  'heading2',
  'heading3',
  'paragraph',
  'bullets',
  'numbered',
  'table',
] as const;

const answerSchema = z.object({
  reply: z.string().max(12_000),
  write: z
    .object({
      blocks: z
        .array(
          z.object({
            kind: z.enum(WORD_KINDS),
            text: z.string().max(6000).nullish(),
            align: z.enum(['left', 'center', 'right']).nullish(),
            items: z.array(z.string().max(2000)).max(60).nullish(),
            rows: z
              .array(z.array(z.string().max(500)).max(12))
              .max(60)
              .nullish(),
          }),
        )
        .max(120)
        .nullish(),
      replaceSelection: z.boolean().nullish(),
      rows: z
        .array(z.array(z.string().max(500)).max(12))
        .max(60)
        .nullish(),
      slides: z
        .array(z.object({ title: z.string().max(300), body: z.string().max(2000) }))
        .max(20)
        .nullish(),
    })
    .nullish(),
});

const answerJsonSchema = {
  type: 'object',
  properties: {
    reply: {
      type: 'string',
      description:
        'What you say to the person in the side panel: plain sentences; a line starting "- " is a list item. When you write into the document, one short sentence saying what you added.',
    },
    write: {
      type: ['object', 'null'],
      description:
        'Content to put into the open document, only when the person asks you to write, add, draft, create or fill something in it. Otherwise null.',
      properties: {
        blocks: {
          type: ['array', 'null'],
          description: 'Word documents only: the writing, in order.',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: [...WORD_KINDS] },
              text: {
                type: ['string', 'null'],
                description:
                  'For a heading or paragraph: plain text. **Two asterisks** make words bold. A new line inside a paragraph is a line break (use it for address lines and sign-offs).',
              },
              align: { type: ['string', 'null'], enum: ['left', 'center', 'right', null] },
              items: {
                type: ['array', 'null'],
                items: { type: 'string' },
                description: 'For a list: each item as plain text.',
              },
              rows: {
                type: ['array', 'null'],
                items: { type: 'array', items: { type: 'string' } },
                description: 'For a table: rows of cells, the first row being the headings.',
              },
            },
            required: ['kind'],
          },
        },
        replaceSelection: {
          type: ['boolean', 'null'],
          description:
            'Word only: true when the writing should replace the text the person selected (they asked to change it).',
        },
        rows: {
          type: ['array', 'null'],
          description: 'Excel only: rows of cell values, the first row being the headings.',
          items: { type: 'array', items: { type: 'string' } },
        },
        slides: {
          type: ['array', 'null'],
          description: 'PowerPoint only: new slides, in order.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              body: { type: 'string', description: 'One point per line.' },
            },
            required: ['title', 'body'],
          },
        },
      },
    },
  },
  required: ['reply', 'write'],
};

type RawWrite = NonNullable<z.output<typeof answerSchema>['write']>;

/* ------------------------------------------------------------------ checking the writing */

/** The most a single answer may write: enough for a long letter or a full page of a sheet. */
const MAX_WORD_CHARS = 40_000;
const MAX_SHEET_CELLS = 720;

const clean = (text: string | null | undefined) =>
  (text ?? '')
    // Control characters other than tabs and new lines never belong in a document.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();

function wordBlocks(raw: RawWrite): DocumentWordBlock[] {
  const blocks: DocumentWordBlock[] = [];
  let chars = 0;
  for (const block of raw.blocks ?? []) {
    let next: DocumentWordBlock | null = null;
    if (block.kind === 'bullets' || block.kind === 'numbered') {
      const items = (block.items ?? []).map(clean).filter(Boolean);
      if (items.length > 0) next = { kind: block.kind, items };
    } else if (block.kind === 'table') {
      const rows = (block.rows ?? [])
        .map((row) => row.map(clean))
        .filter((row) => row.some(Boolean));
      const width = Math.max(0, ...rows.map((row) => row.length));
      if (rows.length > 0 && width > 0) {
        next = {
          kind: 'table',
          rows: rows.map((row) => [...row, ...Array(width - row.length).fill('')]),
        };
      }
    } else {
      const text = clean(block.text);
      if (text) {
        next =
          block.kind === 'paragraph'
            ? { kind: 'paragraph', text, align: block.align ?? null }
            : { kind: block.kind, text: text.replace(/\n+/g, ' ') };
      }
    }
    if (!next) continue;
    chars += JSON.stringify(next).length;
    if (chars > MAX_WORD_CHARS) break;
    blocks.push(next);
  }
  return blocks;
}

function sheetRows(raw: RawWrite): string[][] {
  const rows = (raw.rows ?? []).map((row) => row.map(clean));
  while (rows.length > 0 && !rows.at(-1)!.some(Boolean)) rows.pop();
  let cells = 0;
  const kept: string[][] = [];
  for (const row of rows) {
    cells += row.filter(Boolean).length;
    if (cells > MAX_SHEET_CELLS) break;
    kept.push(row);
  }
  return kept;
}

function slideList(raw: RawWrite): { title: string; body: string }[] {
  return (raw.slides ?? [])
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
 * the one open is dropped, as is anything for a document the person may not change.
 */
export function checkedWrite(
  raw: RawWrite | null | undefined,
  format: keyof typeof FORMAT_WORDS,
  nextCell: string,
): DocumentWrite | null {
  if (!raw) return null;
  if (format === 'docx') {
    const blocks = wordBlocks(raw);
    return blocks.length > 0
      ? { format, blocks, replaceSelection: raw.replaceSelection === true }
      : null;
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

/* --------------------------------------------------------------------- the conversation */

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
  new Intl.DateTimeFormat('en-CA', { timeZone: ctx.tenant.timezone }).format(new Date());

function formatRules(format: keyof typeof FORMAT_WORDS, nextCell: string): string {
  if (format === 'docx') {
    return [
      'For a Word document, write `write.blocks`. The writing goes in where the person’s cursor is.',
      'A letter or formal document on a blank page starts with a letterhead: one paragraph with the business name in bold, then its address, ABN or business number, phone and email on their own lines, using only the details given. Then the date, the greeting, the body, and a sign-off with the writer’s name and role on separate lines.',
      'Use headings only where the document needs sections; use lists and tables only for content that is a list or a table.',
    ].join('\n');
  }
  if (format === 'xlsx') {
    return [
      `For a spreadsheet, write \`write.rows\`: the first row is the headings and each later row one record, one value per cell. The table will start at cell ${nextCell} of the open sheet, so use real cell addresses from there.`,
      'Write numbers as plain digits with a dot for decimals: no currency symbols, units or thousands separators. Write dates as text such as 17 Dec 2026.',
      'The only formulas allowed are =SUM, =AVERAGE, =MIN, =MAX and =COUNT of a cell range, and simple arithmetic between cells and numbers such as =B2*C2. Never use any other function.',
    ].join('\n');
  }
  if (format === 'pptx') {
    return 'For a presentation, write `write.slides`: each slide has a short title (up to eight words) and a body with one point per line (up to six lines). New slides are added after the existing ones.';
  }
  return 'This is a PDF: you can read it but never write into it, so `write` is always null.';
}

/** Answers a message about the open document, and writes into it when asked (ADR-112). */
export async function askDocumentWithMeroAI(
  ctx: TenantContext,
  input: MeroAIDocumentInput,
): Promise<DocumentAnswer> {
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
  const format = document.extension;
  if (format !== 'pdf' && !input.content) {
    throw new AppError('VALIDATION', 'The document’s text did not arrive. Please try again.');
  }
  const canWrite = format !== 'pdf' && hasPermission(ctx, 'files.edit');

  const content = format === 'pdf' ? null : input.content;
  const nextCell = content?.nextCell ?? 'A1';
  const writer = await getMyName(ctx);

  const systemInstruction = [
    `You are MeroAI, the assistant inside the documents of ${ctx.tenant.name}. The person is ${writer} (${ctx.roleName}). Today is ${today(ctx)}.`,
    `The open document is ${FORMAT_WORDS[format]} named "${document.name.replace(/"/g, "'")}".`,
    'Questions, summaries, explanations and analysis: answer in `reply`, from the document only, and set `write` to null. Quote names, figures and dates exactly as the document has them. If the document does not say, say so plainly; never guess.',
    canWrite
      ? 'When the person asks you to write, draft, add, create, fill in or rewrite something in the document, put exactly that content in `write`, complete and ready to use, and say in `reply` in one short sentence what you added. Do not repeat the content in `reply`.'
      : `You cannot write into this document${format === 'pdf' ? ' (it is a PDF)' : ' (the person may only view it)'}. If asked to, say so in \`reply\` and offer the words in \`reply\` instead; \`write\` is always null.`,
    canWrite ? formatRules(format, nextCell) : '',
    canWrite && content?.selection
      ? 'The person has selected some text (given below). If they ask to change, improve, shorten or translate "this" or "the selection", write its replacement and set `write.replaceSelection` to true.'
      : '',
    'Use the business details and the writer’s name and role where the writing needs them. Never invent facts, names, prices, dates, phone numbers or promises: where a needed detail is missing, write a short placeholder in square brackets, like [date].',
    'Write in the language the person writes in, with plain words and the spelling usual for the business’s country.',
    DATA_RULE,
  ]
    .filter(Boolean)
    .join('\n');

  const documentPart =
    format === 'pdf'
      ? {
          inlineData: {
            mimeType: 'application/pdf',
            data: (document.bytes as Buffer).toString('base64'),
          },
        }
      : {
          text: dataBlock('document', {
            text: content!.blank ? '(the document is empty)' : content!.text,
            ...(content!.truncated
              ? { note: 'The document is longer: this is only its beginning.' }
              : {}),
            ...(content!.selection ? { selectedText: content!.selection } : {}),
            ...(format === 'pptx' && content!.slides != null ? { slides: content!.slides } : {}),
          }),
        };

  const { reply, write } = await aiService.generateJson('reasoning', {
    systemInstruction,
    contents: [
      {
        role: 'user',
        parts: [
          documentPart,
          {
            text: [
              dataBlock('business', businessFor(ctx)),
              input.history.length > 0 ? dataBlock('earlier_messages', input.history) : '',
              `The person says: ${input.message}`,
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
      },
    ],
    jsonSchema: answerJsonSchema,
    schema: answerSchema,
    thinking: 'low',
    // Reading a long document carefully takes longer than a short request.
    timeoutMs: 50_000,
  });

  const checked = canWrite ? checkedWrite(write, format, nextCell) : null;
  const words = clean(reply);
  const answer: DocumentAnswer = {
    reply:
      words ||
      (checked ? 'Done: it is in your document.' : 'MeroAI had no answer. Please ask again.'),
    write: checked,
  };

  await withRls(ctx, (tx) =>
    audit(tx, ctx, {
      action: 'ai_assist',
      entityType: 'library_document',
      entityId: input.documentId,
      // Ids, the format and counts only: never the document, the request or the answer.
      context: {
        surface: 'documents',
        action: checked ? 'write' : 'ask',
        format,
        model: aiService.modelFor('reasoning'),
        readChars: content?.text.length ?? null,
        truncated: content?.truncated ?? false,
        wrote: checked
          ? checked.format === 'docx'
            ? checked.blocks.length
            : checked.format === 'xlsx'
              ? checked.rows.length
              : checked.slides.length
          : 0,
      },
    }),
  );
  return answer;
}
