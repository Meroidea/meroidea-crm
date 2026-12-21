import { z } from 'zod';

/** What the report page sends MeroAI: which report and period, never the figures themselves. */
export const REPORT_AI_MODES = ['summary', 'compare', 'analysis', 'question'] as const;
export type ReportAiMode = (typeof REPORT_AI_MODES)[number];

export const reportAiInputSchema = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[a-z-]{1,60}$/),
  query: z.object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    asAt: z.iso.date().optional(),
    year: z.number().int().min(2000).max(2100).optional(),
    by: z.enum(['due', 'date']).optional(),
    basis: z.enum(['accrual', 'cash']).optional(),
  }),
  compare: z.boolean().default(false),
  mode: z.enum(REPORT_AI_MODES),
  question: z.string().trim().max(2000).optional(),
  /** The conversation so far on this page, so follow-up questions make sense. */
  history: z
    .array(z.object({ role: z.enum(['person', 'meroai']), text: z.string().max(6000) }))
    .max(8)
    .default([]),
});
export type ReportAiInput = z.input<typeof reportAiInputSchema>;
export type ReportAiOutput = z.output<typeof reportAiInputSchema>;
