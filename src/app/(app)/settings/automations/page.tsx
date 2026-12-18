import { ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDateTime } from '@/lib/format';
import { AutomationsEditor } from '@/modules/automations/components/automations-editor';
import {
  getAutomationEditorOptions,
  listAutomations,
  listRecentRuns,
} from '@/modules/automations/queries';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Automations' };

/** Settings → Automations (ADR-114): its own page, so a manager can run it without the rest. */
export default async function AutomationsPage() {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'automations.manage');
  const [rules, runs, options] = await Promise.all([
    listAutomations(ctx),
    listRecentRuns(ctx),
    getAutomationEditorOptions(ctx),
  ]);
  const labels = {
    opportunity: ctx.tenant.labels.opportunity.singular,
    opportunities: ctx.tenant.labels.opportunity.plural,
  };

  return (
    <div className="flex w-full max-w-4xl flex-col gap-5">
      {hasPermission(ctx, 'settings.manage') && (
        <Link
          href="/settings"
          className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden className="size-4" /> Settings
        </Link>
      )}
      <PageHeader
        title="Automations"
        description="When something happens, Meroidea does the follow-up for you: tasks, projects, notices and draft orders."
      />
      <Card>
        <CardHeader>
          <CardTitle>Your automations</CardTitle>
          <CardDescription>
            Each automation runs as the person who last saved or switched it on, with their
            permissions at the time it runs. Everything it does is in the audit log.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AutomationsEditor
            labels={labels}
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
