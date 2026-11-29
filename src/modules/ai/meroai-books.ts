import 'server-only';

import { z } from 'zod';

import { zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { buildStatement, recentLodgements } from '@/modules/books/bas-queries';
import { supplierDefaults } from '@/modules/books/bills-queries';
import {
  formatCents,
  parseCents,
  rateBasisPoints,
  taxInInclusive,
  taxOnExclusive,
} from '@/modules/books/money';
import { listAccounts, listTaxCodes } from '@/modules/books/queries';
import { audit } from '@/server/audit';
import { aiService } from '@/server/ai';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { enforceLimits, readAttachment } from './agent';
import type { MeroAIBasReviewInput, MeroAIReadBillInput } from './schemas';
import { DATA_RULE, dataBlock } from './tools/shared';

/**
 * MeroAI in the books (ADR-095). Two helpers, both read-only:
 *
 * - Reviewing a BAS: the statement is worked out by code (bas.ts), never by the model. The model
 *   reads the figures, the checks and the taxed lines, and points at what a careful bookkeeper
 *   would question, citing entries by reference. References are mapped back to entries in code
 *   and any it was not given are dropped. Nothing is changed.
 * - Reading a supplier bill: the model reads a pasted bill, a photo or a PDF into supplier, dates
 *   and lines, choosing accounts and tax codes only from the business's own chart. Code checks the
 *   choices, works out the GST exactly, compares it with the bill's own totals, and hands back a
 *   draft for the bill form. Saving stays the person's click, with the form's own checks.
 *
 * Pay stays private: W1 and W2 reach the model only for someone allowed to see pay, and never
 * by person. Audit rows hold counts and the model only.
 */

function assertConfigured() {
  if (!aiService.isConfigured()) {
    throw new AppError(
      'INTERNAL',
      'MeroAI is not set up yet. Ask the platform owner to add a Gemini API key.',
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Reviewing a BAS

export type BasFinding = {
  severity: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
  suggestion: string;
  entries: { id: string; number: number }[];
};

export type BasReview = {
  summary: string;
  findings: BasFinding[];
  questions: string[];
};

const reviewSchema = z.object({
  summary: z.string().trim().min(1).max(1200),
  findings: z
    .array(
      z.object({
        severity: z.enum(['high', 'medium', 'low']),
        title: z.string().trim().min(1).max(160),
        detail: z.string().trim().min(1).max(800),
        suggestion: z.string().trim().max(600),
        refs: z.array(z.string().max(12)).max(20),
      }),
    )
    .max(12),
  questions: z.array(z.string().trim().min(1).max(300)).max(6),
});

const reviewJsonSchema = {
  type: 'object',
  properties: {
    summary: {
      type: 'string',
      description:
        'Two to four plain sentences: what the statement says and whether it looks ready.',
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['high', 'medium', 'low'] },
          title: { type: 'string' },
          detail: {
            type: 'string',
            description: 'What looks wrong and why, citing figures given.',
          },
          suggestion: { type: 'string', description: 'What the person could check or change.' },
          refs: {
            type: 'array',
            items: { type: 'string' },
            description: 'Entry references such as E12, only from the data given.',
          },
        },
        required: ['severity', 'title', 'detail', 'suggestion', 'refs'],
      },
    },
    questions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Questions worth asking the accountant before lodging.',
    },
  },
  required: ['summary', 'findings', 'questions'],
};

const MAX_LINES = 150;

export async function reviewBasWithMeroAI(
  ctx: TenantContext,
  input: MeroAIBasReviewInput,
): Promise<BasReview> {
  requirePermission(ctx, 'ai.use');
  requirePermission(ctx, 'books.view');
  assertConfigured();
  await enforceLimits(ctx);

  const [statement, previous, accounts, taxCodes] = await Promise.all([
    withRls(ctx, (tx) => buildStatement(tx, ctx, input.periodKey)),
    recentLodgements(ctx, 4),
    listAccounts(ctx, { includeArchived: true }),
    listTaxCodes(ctx, { includeArchived: true }),
  ]);
  if (!statement) throw new AppError('NOT_FOUND', 'That statement period was not found.');

  const payroll = hasPermission(ctx, 'books.view_payroll');
  const hiddenLabels = payroll ? [] : ['W1', 'W2', 'W5', '4'];
  const labels = Object.fromEntries(
    Object.entries(statement.labels).filter(
      ([label, value]) => value !== '' && value !== '0' && !hiddenLabels.includes(label),
    ),
  );
  const defaultCode = new Map(
    accounts.map((account) => [
      account.code,
      taxCodes.find((code) => code.id === account.defaultTaxCodeId)?.code ?? null,
    ]),
  );

  // The largest lines by GST and by amount first: what matters most to the statement.
  const ranked = [...statement.result.items]
    .filter((item) => !item.labels.includes('excluded'))
    .sort((a, b) => {
      const key = (item: typeof a) =>
        (item.gst < 0n ? -item.gst : item.gst) * 20n + (item.gross < 0n ? -item.gross : item.gross);
      const diff = key(b) - key(a);
      return diff > 0n ? 1 : diff < 0n ? -1 : 0;
    })
    .slice(0, MAX_LINES);
  const refs = new Map<string, { id: string; number: number }>();
  const lines = ranked.map((item) => {
    const ref = `E${item.entryNumber}`;
    refs.set(ref, { id: item.entryId, number: item.entryNumber });
    return {
      ref,
      date: item.date,
      description: item.description.slice(0, 80),
      account: `${item.accountCode} ${item.accountName}`,
      accountType: item.accountType,
      taxCode: item.taxCode,
      accountUsualTaxCode: defaultCode.get(item.accountCode) ?? null,
      labels: item.labels,
      includingGst: formatCents(item.gross),
      gst: formatCents(item.gst),
      late: item.late || undefined,
    };
  });
  for (const check of statement.checks) {
    for (const id of check.entryIds) {
      const item = statement.items.find((candidate) => candidate.entryId === id);
      if (item) refs.set(`E${item.entryNumber}`, { id, number: item.entryNumber });
    }
  }

  const data = {
    period: {
      label: statement.period.label,
      start: statement.period.start,
      end: statement.period.end,
    },
    basis: statement.basis,
    reportingMethod: statement.reportingMethod,
    labelsWholeDollars: labels,
    gstFromRecords: statement.exact,
    checks: statement.checks.map((check) => ({
      severity: check.severity,
      message: check.message,
      refs: check.entryIds
        .map((id) => statement.items.find((item) => item.entryId === id))
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
        .map((item) => `E${item.entryNumber}`)
        .slice(0, 15),
    })),
    previousStatements: previous.map((row) => ({
      period: `${row.periodStart} to ${row.periodEnd}`,
      G1: row.labels.G1,
      '1A': row.labels['1A'],
      '1B': row.labels['1B'],
      '9': row.labels['9'],
    })),
    lines,
    linesShown: lines.length,
    linesInPeriod: statement.result.items.length,
    payrollHidden: !payroll,
  };

  const review = await aiService.generateJson('reasoning', {
    systemInstruction: [
      `You review an Australian Business Activity Statement for ${ctx.tenant.name} before it is lodged. Today is ${zonedToday(ctx.tenant.timezone)}. Money is in ${ctx.tenant.currency}; label figures are whole dollars.`,
      'The figures were worked out exactly by the software from the books. Never recalculate or restate a label differently, and never invent a figure, an entry or a rule. Cite entries only by the refs given (E12).',
      'Look for what an experienced Australian bookkeeper would question: GST claimed on things that usually carry none (wages, super, bank account fees, interest, ATO payments, stamp duty, most government fees, residential rent, donations, gifts to staff, entertainment that is not deductible); GST-free codes on things that usually include GST; a tax code different from the account’s usual one; capital items (equipment, vehicles, computers) coded as ordinary expenses or the reverse; sales coded as GST-free or exports without an obvious reason; large or unusual amounts; big swings against previous statements; entries entered late into a lodged period; and every check the software raised.',
      'Be specific and brief. Rank by how much it could change what is paid or refunded. If nothing stands out, say so and give no findings. Where a judgment depends on facts you do not have (private use, whether an item is capital, whether a supplier is registered), say what to check and suggest asking the accountant. Never say the statement has been or will be lodged.',
      'Use plain Australian English, no markdown.',
      DATA_RULE,
    ].join('\n'),
    contents: [{ role: 'user', parts: [{ text: dataBlock('statement', data) }] }],
    jsonSchema: reviewJsonSchema,
    schema: reviewSchema,
    thinking: 'low',
    timeoutMs: 40_000,
  });

  const findings: BasFinding[] = review.findings.map((finding) => ({
    severity: finding.severity,
    title: finding.title,
    detail: finding.detail,
    suggestion: finding.suggestion,
    entries: [...new Set(finding.refs.map((ref) => ref.trim().toUpperCase()))]
      .map((ref) => refs.get(ref))
      .filter((entry): entry is { id: string; number: number } => Boolean(entry)),
  }));

  await withRls(ctx, (tx) =>
    audit(tx, ctx, {
      action: 'ai_assist',
      entityType: 'ai_assistant',
      entityId: null,
      context: {
        surface: 'books',
        action: 'bas_review',
        model: aiService.modelFor('reasoning'),
        lines: lines.length,
        findings: findings.length,
      },
    }),
  );
  return { summary: review.summary, findings, questions: review.questions };
}

// ---------------------------------------------------------------------------------------------
// Reading a supplier bill

export type BillDraft = {
  supplierName: string;
  supplierReference: string;
  date: string;
  dueDate: string;
  amountsAre: 'inclusive' | 'exclusive';
  notes: string;
  items: { accountId: string; description: string; amount: string; taxCodeId: string }[];
};

export type BillReading = {
  draft: BillDraft;
  /** Worked out from the lines, as the bill form will. */
  total: string;
  gst: string;
  /** Where the bill's own totals or the choices need a look. */
  warnings: string[];
  supplierKnown: boolean;
};

const amountText = z
  .union([z.number(), z.string()])
  .transform((value) => String(value).replace(/[$,\s]/g, ''))
  .pipe(z.string().regex(/^-?\d{1,12}(\.\d{1,4})?$/));

const billReadSchema = z.object({
  supplierName: z.string().trim().max(160).nullable(),
  supplierReference: z.string().trim().max(100).nullable(),
  date: z.iso.date().nullable(),
  dueDate: z.iso.date().nullable(),
  amountsInclude: z.enum(['gst_included', 'gst_added', 'no_gst']),
  lines: z
    .array(
      z.object({
        description: z.string().trim().max(300),
        amount: amountText,
        accountCode: z.string().trim().max(12).nullable(),
        taxCode: z.string().trim().max(12).nullable(),
      }),
    )
    .max(40),
  documentTotal: amountText.nullable(),
  documentGst: amountText.nullable(),
  notes: z.string().trim().max(600).nullable(),
});

const billReadJsonSchema = {
  type: 'object',
  properties: {
    supplierName: { type: ['string', 'null'], description: 'The business that issued the bill.' },
    supplierReference: { type: ['string', 'null'], description: 'Their invoice number.' },
    date: { type: ['string', 'null'], description: 'Invoice date, YYYY-MM-DD.' },
    dueDate: { type: ['string', 'null'], description: 'Due date, YYYY-MM-DD, or null.' },
    amountsInclude: {
      type: 'string',
      enum: ['gst_included', 'gst_added', 'no_gst'],
      description:
        'gst_included: line amounts already include GST; gst_added: GST is added on top of the line amounts; no_gst: the bill charges no GST.',
    },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          description: { type: 'string' },
          amount: { type: 'string', description: 'The line amount exactly as on the bill.' },
          accountCode: {
            type: ['string', 'null'],
            description: 'Code of the best account from the chart given, or null.',
          },
          taxCode: {
            type: ['string', 'null'],
            description: 'Code of the purchase tax code from those given, or null.',
          },
        },
        required: ['description', 'amount', 'accountCode', 'taxCode'],
      },
    },
    documentTotal: { type: ['string', 'null'], description: 'The bill total as printed.' },
    documentGst: { type: ['string', 'null'], description: 'The GST as printed.' },
    notes: { type: ['string', 'null'], description: 'Anything else worth noting, briefly.' },
  },
  required: [
    'supplierName',
    'supplierReference',
    'date',
    'dueDate',
    'amountsInclude',
    'lines',
    'documentTotal',
    'documentGst',
    'notes',
  ],
};

/** "1234.5", "-12.3456" → cents, rounded half up at the cent, exactly (no floating point). */
function cents(text: string | null | undefined): bigint | null {
  const match = /^(-?)(\d{1,12})(?:\.(\d{1,4}))?$/.exec(text ?? '');
  if (!match) return null;
  const [, sign = '', whole = '0', fraction = ''] = match;
  const tenThousandths = BigInt(fraction.padEnd(4, '0'));
  const value =
    BigInt(whole) * 100n + tenThousandths / 100n + (tenThousandths % 100n >= 50n ? 1n : 0n);
  return sign === '-' ? -value : value;
}

const addDays = (date: string, days: number) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

export async function readBillWithMeroAI(
  ctx: TenantContext,
  input: MeroAIReadBillInput,
): Promise<BillReading> {
  requirePermission(ctx, 'ai.use');
  requirePermission(ctx, 'books.record');
  assertConfigured();
  if (!input.text && !input.file) {
    throw new AppError('VALIDATION', 'Paste the bill or attach a photo or PDF of it.');
  }
  await enforceLimits(ctx);
  const attachment = input.file ? await readAttachment(input.file) : null;
  const today = zonedToday(ctx.tenant.timezone);

  const [accounts, taxCodes, suppliers] = await Promise.all([
    listAccounts(ctx),
    listTaxCodes(ctx),
    supplierDefaults(ctx),
  ]);
  const chart = accounts
    .filter((account) => !account.isBank && ['expense', 'asset'].includes(account.type))
    // Wages, super and rounding are posted by the books themselves, never from a bill.
    .filter(
      (account) =>
        !['wages_expense', 'super_expense', 'bas_rounding'].includes(account.systemKey ?? ''),
    )
    .map((account) => ({ code: account.code, name: account.name, type: account.subtype }));
  const codes = taxCodes
    .filter((code) => code.appliesTo !== 'sales')
    .map((code) => ({ code: code.code, name: code.name, kind: code.kind, rate: code.rate }));

  const parts: { text?: string; inlineData?: { mimeType: string; data: string } }[] = [
    {
      text: [
        dataBlock('chart_of_accounts', chart),
        dataBlock('purchase_tax_codes', codes),
        input.text ? dataBlock('bill_text', input.text) : '',
      ].join('\n'),
    },
  ];
  if (attachment && attachment.mimeType !== 'text/plain') {
    parts.push({
      inlineData: { mimeType: attachment.mimeType, data: attachment.bytes.toString('base64') },
    });
  } else if (attachment) {
    parts.push({
      text: dataBlock('bill_text_file', attachment.bytes.toString('utf8').slice(0, 20_000)),
    });
  }

  const read = await aiService.generateJson('reasoning', {
    systemInstruction: [
      `You read a supplier's bill (tax invoice) for an Australian business. Today is ${today}. Money is in ${ctx.tenant.currency}.`,
      'Copy the supplier, invoice number, dates and each line exactly as printed; never invent an amount. Keep the bill’s own lines; if it has only a total, use one line.',
      'Say whether line amounts include GST, have GST added, or carry no GST (an unregistered supplier, or GST-free items such as basic food). A bill whose total is the lines plus a GST line has GST added.',
      'For each line choose the best account from the chart given (equipment, vehicles and computers over a few hundred dollars are capital assets) and a purchase tax code: the taxable code for GST, the GST-free code for items with none, the capital code for assets bought with GST. Use only codes given; null when unsure.',
      DATA_RULE,
    ].join('\n'),
    contents: [{ role: 'user', parts }],
    jsonSchema: billReadJsonSchema,
    schema: billReadSchema,
    thinking: 'low',
    timeoutMs: 40_000,
  });

  const warnings: string[] = [];
  const accountByCode = new Map(accounts.map((account) => [account.code.toLowerCase(), account]));
  const taxByCode = new Map(taxCodes.map((code) => [code.code.toLowerCase(), code]));
  const known = read.supplierName
    ? suppliers.find(
        (supplier) => supplier.supplierName.toLowerCase() === read.supplierName!.toLowerCase(),
      )
    : undefined;
  const amountsAre: 'inclusive' | 'exclusive' =
    read.amountsInclude === 'gst_added' ? 'exclusive' : 'inclusive';
  const gstFree = taxCodes.find((code) => code.systemKey === 'gst_free_expenses');

  const items = read.lines
    .map((line) => {
      const amount = cents(line.amount);
      if (amount === null || amount <= 0n) return null;
      const chosen = line.accountCode
        ? accountByCode.get(line.accountCode.toLowerCase())
        : undefined;
      const account =
        chosen && !chosen.isBank && ['expense', 'asset'].includes(chosen.type) ? chosen : undefined;
      let tax = line.taxCode ? taxByCode.get(line.taxCode.toLowerCase()) : undefined;
      if (tax && tax.appliesTo === 'sales') tax = undefined;
      if (read.amountsInclude === 'no_gst') tax = gstFree ?? tax;
      return {
        accountId: account?.id ?? known?.accountId ?? '',
        description: line.description,
        amount: formatCents(amount),
        taxCodeId: tax?.id ?? account?.defaultTaxCodeId ?? known?.taxCodeId ?? '',
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
  if (items.length === 0) {
    throw new AppError('VALIDATION', 'MeroAI could not find any amounts on that bill.');
  }
  if (items.some((item) => !item.accountId)) warnings.push('Choose an account for every line.');

  // The GST as the bill form will work it out, line by line.
  let total = 0n;
  let gst = 0n;
  for (const item of items) {
    const amount = parseCents(item.amount) ?? 0n;
    const rate = taxCodes.find((code) => code.id === item.taxCodeId)?.rate ?? '0';
    const points = rateBasisPoints(rate) ?? 0n;
    const tax =
      amountsAre === 'inclusive' ? taxInInclusive(amount, points) : taxOnExclusive(amount, points);
    gst += tax;
    total += amountsAre === 'inclusive' ? amount : amount + tax;
  }
  const printedTotal = cents(read.documentTotal);
  const printedGst = cents(read.documentGst);
  if (printedTotal !== null && printedTotal !== total) {
    warnings.push(
      `The lines come to ${formatCents(total)} but the bill’s total is ${formatCents(printedTotal)}. Check the lines and whether amounts include GST.`,
    );
  }
  if (printedGst !== null) {
    const difference = printedGst - gst;
    if (difference > 2n || difference < -2n) {
      warnings.push(
        `The GST works out at ${formatCents(gst)} but the bill shows ${formatCents(printedGst)}. Check each line’s tax code.`,
      );
    }
  }
  if (gst > 0n && total > 8250n && !read.supplierReference) {
    warnings.push('No invoice number was found. A tax invoice is needed to claim GST over $82.50.');
  }

  const date = read.date && read.date <= addDays(today, 1) ? read.date : today;
  if (read.date && read.date !== date)
    warnings.push('The bill’s date was in the future; today is used.');
  const dueDate = read.dueDate && read.dueDate >= date ? read.dueDate : addDays(date, 30);

  await withRls(ctx, (tx) =>
    audit(tx, ctx, {
      action: 'ai_assist',
      entityType: 'ai_assistant',
      entityId: null,
      context: {
        surface: 'books',
        action: 'read_bill',
        model: aiService.modelFor('reasoning'),
        lines: items.length,
        file: attachment ? attachment.mimeType : null,
        warnings: warnings.length,
      },
    }),
  );

  return {
    draft: {
      supplierName: read.supplierName ?? '',
      supplierReference: read.supplierReference ?? '',
      date,
      dueDate,
      amountsAre,
      notes: read.notes ?? '',
      items,
    },
    total: formatCents(total),
    gst: formatCents(gst),
    warnings,
    supplierKnown: Boolean(known),
  };
}
