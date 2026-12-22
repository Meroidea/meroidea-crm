import 'server-only';

import { AppError } from '@/lib/errors';
import { enforceLimits } from '@/modules/ai/agent';
import { clean } from '@/modules/ai/markdown-blocks';
import { DATA_RULE, dataBlock } from '@/modules/ai/tools/shared';
import { aiService } from '@/server/ai';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { logReportAccess, type ReportAccessAction } from './access-log';
import { comparisonSummary, documentForModel } from './document';
import { generateReport, prepareReport } from './generate';
import { previousPeriod } from './periods';
import type { ReportAiMode, ReportAiOutput } from './schemas';

/*
 * MeroAI on a report (ADR-120): summarise it, compare it with the cycle before, analyse it in
 * depth, or answer a question about it.
 *
 * - The report is generated again here, as the person, from its period: MeroAI never sees more
 *   than the page shows them, and nothing comes from the browser but the period.
 * - Figures reach the model only inside `dataBlock` fences with `DATA_RULE`: a report can hold
 *   names and descriptions people typed.
 * - Changes between periods are worked out in code (`comparisonSummary`, exact cents); the model
 *   is told to quote them, never to do its own arithmetic.
 * - MeroAI only reads and explains: it changes nothing.
 * - Each request counts against MeroAI's limits and is kept in the report access log and the
 *   audit log with the report, period, mode and counts only — never the question or the answer
 *   (ADR-074).
 */

const LOG_ACTION: Record<ReportAiMode, ReportAccessAction> = {
  summary: 'ai_summary',
  compare: 'ai_compare',
  analysis: 'ai_analysis',
  question: 'ai_question',
};

const TASKS: Record<ReportAiMode, string> = {
  summary: [
    'Summarise this report for a busy owner or manager.',
    'Start with one sentence on the overall picture, then 5 to 8 bullet points with the most important figures (quote them exactly as given, with the currency),',
    'then a short "Needs attention" list of anything unusual, at risk or worth checking. Keep it under 300 words.',
  ].join(' '),
  compare: [
    'Compare this period with the previous cycle, using the `comparison` data: it already holds every change, worked out exactly.',
    'Write: ## Headline changes (the summary figures, now vs before, change and % change);',
    '## Biggest movers (the largest increases and decreases, with amounts and %);',
    '## What may explain it (only what the data supports; label anything else clearly as a possibility to check);',
    '## What to watch next. Use a small table where it helps.',
  ].join(' '),
  analysis: [
    'Write a detailed analysis of this report, as an experienced analyst and accountant would for the business owner.',
    'Use these sections: ## Overview; ## Key figures; ## Composition and concentration (which lines make up most of the totals, and any dependence on a few);',
    '## Changes since the previous cycle (only if `comparison` data is given; quote its figures); ## Risks and anomalies (unusual, negative or missing figures, the report’s warnings);',
    '## Recommended actions (specific, practical and in priority order). Be thorough but concrete; use tables where they help.',
  ].join(' '),
  question:
    'Answer the person’s question about this report directly and concisely, then add any figure from the report that helps.',
};

function instruction(ctx: TenantContext, mode: ReportAiMode, category: string): string {
  return [
    `You are MeroAI, the assistant inside Meroidea, helping ${ctx.tenant.name} understand one of its reports.`,
    TASKS[mode],
    'Rules:',
    '- Use only the figures in the report data. Never invent figures, names, dates or causes. If the report does not hold what is needed, say so plainly.',
    '- Do not do arithmetic yourself when the data already gives a total, a change or a percentage: quote it. If you must combine figures, say it is approximate.',
    `- Amounts are in ${ctx.tenant.currency}. Write money with the currency symbol and two decimals.`,
    '- If the report has warnings (for example pay left out, or rows left out), mention how they limit the conclusions.',
    category === 'compliance' || category === 'financial'
      ? '- This is general information from the books, not tax or legal advice: for lodgement or tax decisions, suggest confirming with the business’s accountant or tax agent.'
      : '',
    '- You cannot change anything in Meroidea; never say you have.',
    '- Write plain Markdown only: headings (##), short paragraphs, bullet or numbered lists, and simple tables. No links, pictures or HTML.',
    DATA_RULE,
  ]
    .filter(Boolean)
    .join('\n');
}

export async function askReportWithMeroAI(
  ctx: TenantContext,
  input: ReportAiOutput,
): Promise<{ reply: string; comparedWith: string | null }> {
  requirePermission(ctx, 'ai.use');
  if (input.mode === 'question' && !input.question) {
    throw new AppError('VALIDATION', 'Type a question about the report first.');
  }
  // Access first: a report the person may not run is "not found", before any limit is used.
  const prepared = await prepareReport(ctx, input.key, input.query);
  if (prepared.blocked) throw new AppError('CONFLICT', prepared.blocked);
  if (prepared.problem) throw new AppError('VALIDATION', prepared.problem);
  const wantsComparison = input.mode === 'compare' || input.compare;
  if (input.mode === 'compare' && !previousPeriod(prepared.period, prepared.fyStartMonth)) {
    throw new AppError(
      'VALIDATION',
      'This report shows things as they stand now, so it has no previous cycle to compare with.',
    );
  }
  if (!aiService.isConfigured()) {
    throw new AppError(
      'INTERNAL',
      'MeroAI is not set up yet. Ask the platform owner to add a Gemini API key.',
    );
  }
  await enforceLimits(ctx);

  const { document, previous } = await generateReport(ctx, prepared, { compare: wantsComparison });
  const data = documentForModel(document);
  const comparison = previous ? comparisonSummary(document, previous) : null;

  const parts = [
    dataBlock('report', data),
    comparison
      ? dataBlock('comparison', {
          current: document.periodLabel,
          previous: previous!.periodLabel,
          ...comparison,
        })
      : '',
    input.history.length > 0 ? dataBlock('earlier_messages', input.history) : '',
    input.mode === 'question'
      ? `The person asks:\n${dataBlock('question', input.question)}`
      : `Do the task for the ${document.title} report above.`,
  ].filter(Boolean);

  const { response, model } = await aiService.generate(
    'reasoning',
    [{ role: 'user', parts: [{ text: parts.join('\n\n') }] }],
    {
      systemInstruction: instruction(ctx, input.mode, document.category),
      maxOutputTokens: input.mode === 'analysis' ? 12_288 : 6_144,
    },
    {
      thinking: input.mode === 'analysis' ? 'medium' : 'low',
      timeoutMs: 90_000,
      fallbackTimeoutMs: 60_000,
    },
  );
  let reply = clean(aiService.responseText(response)).slice(0, 30_000);
  if (!reply) reply = 'MeroAI had no answer this time. Please try again.';

  await withRls(ctx, (tx) =>
    logReportAccess(tx, ctx, LOG_ACTION[input.mode], document, prepared.options, {
      model,
      rowsSent: data.sections.reduce((sum, section) => sum + section.rows.length, 0),
      rowsLeftOut: data.rowsLeftOut,
      compared: Boolean(previous),
    }),
  );
  return { reply, comparedWith: document.comparedWith?.label ?? null };
}
