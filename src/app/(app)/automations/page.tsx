import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDateTime } from '@/lib/format';
import { AutomationBuilder } from '@/modules/automations/components/automation-builder';
import { AutomationsEditor } from '@/modules/automations/components/automations-editor';
import { EmailApprovals } from '@/modules/automations/components/email-approvals';
import {
  countStepsDone,
  getAutomationEditorOptions,
  listAutomations,
  listEmailApprovals,
  listRecentRuns,
} from '@/modules/automations/queries';
import { recipesFor } from '@/modules/automations/recipes';
import { isAiConfigured } from '@/server/ai';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Automations' };

/** Automations (ADR-114, ADR-148): a main module of its own, outside Settings (ADR-119). */
export default async function AutomationsPage() {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'automations.manage');
  const [rules, runs, options, approvals, stepsDone] = await Promise.all([
    listAutomations(ctx),
    listRecentRuns(ctx),
    getAutomationEditorOptions(ctx),
    listEmailApprovals(ctx),
    countStepsDone(ctx),
  ]);

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <PageHeader
        title="Automations"
        description="Say what you want done once, and Meroidea does it every time."
      />
      <EmailApprovals items={approvals.items} total={approvals.total} />
      <AutomationBuilder
        options={options}
        // One already set up is not offered twice.
        recipes={recipesFor(options).filter(
          ({ draft }) => !rules.some((rule) => rule.name === draft.name),
        )}
        meroAI={hasPermission(ctx, 'ai.use') && isAiConfigured()}
      />
      <Card>
        <CardHeader>
          <CardTitle>Your automations</CardTitle>
          <CardDescription>
            {stepsDone > 0 && (
              <span className="mb-1 block font-medium text-foreground">
                {stepsDone.toLocaleString('en-AU')} job{stepsDone === 1 ? '' : 's'} done for you in
                the last 30 days.
              </span>
            )}
            Each automation runs as the person who last saved or switched it on, with their
            permissions at the time it runs. Everything it does is in the audit log.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AutomationsEditor
            options={options}
            rules={rules.map((rule) => ({
              id: rule.id,
              name: rule.name,
              trigger: rule.trigger,
              conditions: rule.conditions,
              isActive: rule.isActive,
              runAsName: rule.runAsName,
              actions: rule.actions,
              lastRun: rule.lastRun
                ? { status: rule.lastRun.status, at: formatDateTime(ctx, rule.lastRun.at) }
                : null,
            }))}
            runs={runs.map((entry) => ({
              id: entry.id,
              automationName: entry.automationName,
              status: entry.status,
              at: formatDateTime(ctx, entry.startedAt),
              subjectHref: entry.subjectHref,
              steps: entry.steps,
            }))}
          />
        </CardContent>
      </Card>
    </div>
  );
}
