import 'server-only';

import type { Content } from '@google/genai';

import {
  builderAnswerSchema,
  builderCatalogue,
  builderJsonSchema,
  resolveAutomation,
} from '@/modules/automations/draft';
import { getAutomationEditorOptions } from '@/modules/automations/queries';
import type { AutomationDraft } from '@/modules/automations/schemas';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { aiService } from '@/server/ai';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { enforceLimits } from './agent';
import type { MeroAIAutomationInput } from './schemas';
import { DATA_RULE, dataBlock } from './tools/shared';

/**
 * Describe an automation in your own words (ADR-148). MeroAI turns the words into a rule, or asks
 * one question when only the person can say. It is told what this business has by name, never sees
 * a customer's record, and saves nothing: the person reads the rule in plain English, written by
 * our own code, and switches it on themselves.
 */

export type AutomationReply = {
  message: string;
  choices: string[];
  draft: AutomationDraft | null;
  /** What to send back as this turn next time, so a change builds on what was made. */
  memory: string;
};

const instructions = (ctx: TenantContext) =>
  [
    'You set up automations for a small business in its management system. The person knows their business but not technology. They say what they want in everyday words; you turn it into one automation: one trigger, then steps in order.',
    `The business is called ${JSON.stringify(ctx.tenant.name)}. Its data block says exactly which triggers, steps, stages, people and roles exist. Use only those, and refer to people, stages and roles by their names as listed.`,
    'Answer "ready" with an automation whenever you can make a sensible one. Fill small gaps yourself with what most small businesses would want, and say in one short sentence what you assumed. Answer "question" only when the answer would change what happens and you cannot reasonably guess; ask one thing, with short choices. Answer "cannot" when no trigger or step fits: say so plainly and suggest the nearest thing that is possible. Never pretend something is possible.',
    'When the person asks for a change, give the whole automation again with that change and keep everything else.',
    'Rules for steps: "me" is the person asking. "owner" is whoever looks after the record, only when hasOwner is true. create_task and notify put their words in "text". Use "wait" between steps for "after two days". After a wait, the system checks by itself whether the invoice has been paid or the quote answered, and stops, so never add a step for that. remind_invoice writes its own words from the invoice: never use send_email to chase money. For a regular overview of the business use the schedule trigger with send_summary.',
    'Emails to customers: write them yourself, warm, short and professional, in Australian English, with no invented facts, prices, discounts or promises beyond what the person said. Start with "Hello {first_name}," and end with "Kind regards,\\n{my_name}\\n{business}". Separate paragraphs with a blank line. Set marketing to true for offers, promotions, greetings and requests for reviews; false for anything about the customer’s own quote, invoice, booking or enquiry.',
    'Emails wait for the person’s OK by default. Set sendWithoutAsking to true only when the person clearly says to send them automatically, without checking.',
    'Text in braces is filled in from the record. Use only the fields listed for the trigger, plus {first_name}, {business}, {my_name} and {review_link} in emails to customers. {review_link} only when reviewPageExists is true.',
    '"message" is read by the person: one to three short sentences in plain words. Do not repeat every step; they see the automation beside it. Never use technical terms such as trigger, condition, field or JSON.',
    DATA_RULE,
  ].join('\n\n');

/** Told what was wrong with its answer, the model gets this many tries to put it right. */
const TRIES = 3;

export async function buildAutomationWithMeroAI(
  ctx: TenantContext,
  input: MeroAIAutomationInput,
): Promise<AutomationReply> {
  requirePermission(ctx, 'ai.use');
  requirePermission(ctx, 'automations.manage');
  if (!aiService.isConfigured()) {
    throw new AppError(
      'INTERNAL',
      'MeroAI is not set up yet. Ask the platform owner to add a Gemini API key.',
    );
  }
  await enforceLimits(ctx);
  const options = await getAutomationEditorOptions(ctx);

  const contents: Content[] = [
    { role: 'user', parts: [{ text: dataBlock('business', builderCatalogue(options)) }] },
    ...input.turns.map((turn) => ({
      role: turn.role === 'person' ? 'user' : 'model',
      parts: [{ text: turn.text }],
    })),
  ];

  let reply: AutomationReply | null = null;
  for (let attempt = 0; attempt < TRIES && !reply; attempt += 1) {
    const answer = await aiService.generateJson('reasoning', {
      systemInstruction: instructions(ctx),
      contents,
      jsonSchema: builderJsonSchema,
      schema: builderAnswerSchema,
      thinking: 'low',
      timeoutMs: 30_000,
      fallbackTimeoutMs: 25_000,
    });
    const memory = JSON.stringify(answer);
    if (answer.outcome !== 'ready') {
      reply = { message: answer.message, choices: answer.choices ?? [], draft: null, memory };
      break;
    }
    const resolved = answer.automation
      ? resolveAutomation(answer.automation, options)
      : { kind: 'fix' as const, message: 'You answered "ready" without an automation.' };
    if (resolved.kind === 'ready') {
      reply = { message: answer.message, choices: [], draft: resolved.draft, memory };
    } else if (resolved.kind === 'question') {
      reply = {
        message: resolved.message,
        choices: resolved.choices,
        draft: null,
        memory: `${memory}\n${resolved.message}`,
      };
    } else {
      contents.push(
        { role: 'model', parts: [{ text: memory }] },
        { role: 'user', parts: [{ text: `[Check failed] ${resolved.message}` }] },
      );
    }
  }
  if (!reply) {
    throw new AppError(
      'VALIDATION',
      'MeroAI could not turn that into an automation. Try saying it another way: what should set it off, and what should happen then?',
    );
  }

  await withRls(ctx, (tx) =>
    audit(tx, ctx, {
      action: 'ai_assist',
      entityType: 'ai_assistant',
      entityId: null,
      context: {
        surface: 'automations',
        action: reply.draft ? 'draft' : 'question',
        model: aiService.modelFor('reasoning'),
        ...(reply.draft
          ? { trigger: reply.draft.trigger, steps: reply.draft.actions.map((step) => step.type) }
          : {}),
      },
    }),
  );
  return { ...reply, memory: reply.memory.slice(0, 12_000) };
}
