import 'server-only';

import { z } from 'zod';

import { canAccess } from '@/lib/permissions/scope';
import { getPipelineConfig, type Stage } from '@/modules/pipelines/queries';
import { hasPermission } from '@/server/context';

import type { StageMoveArtifact } from '../types';
import { feedback, resolveOpportunity, type ToolDefinition } from './shared';

const args = z.object({
  opportunityId: z.uuid().optional(),
  opportunityName: z.string().trim().max(200).optional(),
  stageName: z.string().trim().min(1).max(120),
});
type Args = z.output<typeof args>;

/**
 * The stage a person named: its exact name, else one starting with it, else one containing it,
 * else, for "won" or "lost", the pipeline's only stage of that kind. Several matches at one level
 * are returned for the model to ask about, never guessed between.
 */
export function matchStage(
  stages: Stage[],
  name: string,
):
  | { kind: 'found'; stage: Stage }
  | { kind: 'ambiguous'; names: string[] }
  | { kind: 'none'; names: string[] } {
  const live = stages.filter((stage) => stage.isActive);
  const wanted = name.trim().toLowerCase();
  const tiers = [
    live.filter((stage) => stage.name.toLowerCase() === wanted),
    live.filter((stage) => stage.name.toLowerCase().startsWith(wanted)),
    live.filter((stage) => stage.name.toLowerCase().includes(wanted)),
    wanted === 'won' || wanted === 'lost' ? live.filter((stage) => stage.category === wanted) : [],
  ];
  for (const tier of tiers) {
    if (tier.length === 1) return { kind: 'found', stage: tier[0]! };
    if (tier.length > 1) return { kind: 'ambiguous', names: tier.map((stage) => stage.name) };
  }
  return { kind: 'none', names: live.map((stage) => stage.name) };
}

/**
 * Moving an opportunity to another stage, prepared for the person to confirm (ADR-115). The
 * opportunity is found through the module's scoped queries and refused here when the person may
 * not edit it; confirming runs the opportunities service's own move, so required fields,
 * document gates, approvals and the lost reason all apply exactly as on the board.
 */
export const moveOpportunityStageTool: ToolDefinition<Args> = {
  name: 'move_opportunity_stage',
  description:
    'Prepare moving an opportunity (deal) to another stage of its pipeline, for the user to confirm. Use for "move X to Proposal", "mark X as won", "X is lost".',
  parameters: {
    type: 'object',
    properties: {
      opportunityId: { type: 'string', description: 'The id of the opportunity being viewed.' },
      opportunityName: {
        type: 'string',
        description: 'The opportunity’s name, as the user said it.',
      },
      stageName: {
        type: 'string',
        description: 'The stage to move it to, e.g. "Proposal" or "Won".',
      },
    },
    required: ['stageName'],
  },
  args,
  available: ({ ctx }) => hasPermission(ctx, 'opportunities.edit'),

  async run(input, { ctx }) {
    if (!input.opportunityId && !input.opportunityName) {
      return feedback('Ask the user which opportunity to move.');
    }
    const match = await resolveOpportunity(ctx, input);
    if (match.kind === 'ambiguous') {
      return feedback('Several opportunities match. Ask the user which one they mean.', {
        options: match.options.map((option) => ({ name: option.name, contact: option.contact })),
      });
    }
    // Not found, or found but outside what the person may edit: the same answer, so a move
    // cannot be used to learn about a record (rules/security.md).
    if (match.kind === 'none' || !canAccess(ctx, 'opportunities.edit', match.opportunity)) {
      return feedback(
        'No opportunity the user can change matches that. Ask them to check the name.',
      );
    }
    const opportunity = match.opportunity;
    const pipeline = await getPipelineConfig(ctx, opportunity.pipelineId);
    const stage = matchStage(pipeline.stages, input.stageName);
    if (stage.kind === 'ambiguous') {
      return feedback('Several stages match. Ask the user which one.', { stages: stage.names });
    }
    if (stage.kind === 'none') {
      return feedback('No stage in this pipeline has that name. These are its stages.', {
        stages: stage.names,
      });
    }
    if (stage.stage.id === opportunity.stageId) {
      return feedback(
        `It is already in ${stage.stage.name}. Tell the user nothing needs to change.`,
      );
    }

    const warnings: string[] = [];
    if (opportunity.status !== 'open') {
      warnings.push(`This one is ${opportunity.status}; moving it changes that.`);
    }
    if (opportunity.pendingApproval) {
      warnings.push('A stage approval is already waiting for this one.');
    }
    if (stage.stage.requiredDocumentTypeIds.length > 0 || stage.stage.requiredFields.length > 0) {
      warnings.push(`${stage.stage.name} has entry requirements; the move checks them.`);
    }

    const artifact: StageMoveArtifact = {
      kind: 'stage_move',
      opportunityId: opportunity.id,
      opportunityName: opportunity.name,
      contactName: opportunity.contactName,
      fromStageName: opportunity.stageName,
      toStageId: stage.stage.id,
      toStageName: stage.stage.name,
      toCategory: stage.stage.category,
      lostReasons: stage.stage.category === 'lost' ? pipeline.lostReasons : [],
      requiresApproval: stage.stage.requiresApproval,
      warnings,
    };
    return {
      kind: 'artifact',
      artifact,
      reply: `Ready to move ${opportunity.name} from ${opportunity.stageName} to ${stage.stage.name}. Confirm it below.`,
      audit: { opportunityId: opportunity.id, category: stage.stage.category },
    };
  },
};
