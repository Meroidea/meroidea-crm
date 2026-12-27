import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/data/page-header';
import { PrintButton } from '@/components/data/print-button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import {
  RecordDeclarationForm,
  VoidDeclarationForm,
  WorkersCompPolicyForm,
} from '@/modules/payroll/components/workers-comp-tools';
import { STATE_NAMES, toCents } from '@/modules/payroll/payroll-tax';
import { WAGE_PARTS, WAGE_PART_KEYS } from '@/modules/payroll/workers-comp';
import { workersCompOverview } from '@/modules/payroll/workers-comp-queries';
import { centsToAmount } from '@/modules/roster/rules';
import { requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Workers’ compensation' };

export default async function WorkersCompPage() {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'payroll.manage');
  const data = await workersCompOverview(ctx);
  const money = (cents: number) => formatMoney(centsToAmount(cents), ctx.tenant.currency);

  return (
    <div className="flex w-full max-w-6xl flex-col gap-5">
      <nav aria-label="Breadcrumb" className="no-print text-sm text-muted-foreground">
        <Link href="/payroll" className="underline-offset-4 hover:underline">
          Payroll
        </Link>{' '}
        / Workers’ compensation
      </nav>
      <PageHeader
        title="Workers’ compensation wage declarations"
        description={ctx.tenant.legalName ?? ctx.tenant.name}
        actions={<PrintButton />}
      />
      <Notice tone="info" title="How wages are counted" dismissible>
        Each scheme counts wages by its own definition. Pay from released payslips is split into the
        parts definitions differ on; each policy counts the parts its insurer’s definition includes.
        People count in the state set under Payroll tax (where they work). Add fringe benefits,
        contractors deemed workers and pay outside Meroidea as other wages, then declare to your
        insurer and record it here.
      </Notice>
      {data.unplaced.length > 0 && (
        <p className="text-sm text-destructive">
          {data.unplaced.length} {data.unplaced.length === 1 ? 'person has' : 'people have'} no
          state, so their wages are in no policy. Set them under{' '}
          <Link href="/payroll/payroll-tax" className="underline">
            Payroll tax
          </Link>
          .
        </p>
      )}

      {data.policies.map(({ policy, scheme, periods }) => (
        <section
          key={policy.id}
          aria-labelledby={`wc-${policy.state}`}
          className="flex flex-col gap-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 id={`wc-${policy.state}`} className="text-base font-semibold">
              {STATE_NAMES[policy.state]}
            </h2>
            <span className="text-sm text-muted-foreground">
              {policy.insurer ?? scheme.scheme}
              {policy.policyNumber ? `, policy ${policy.policyNumber}` : ''}
            </span>
            {scheme.confirmed ? (
              <Badge variant="secondary">Definition from {scheme.scheme}</Badge>
            ) : (
              <Badge variant="outline">Definition to check with your insurer</Badge>
            )}
          </div>
          <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            <p>{scheme.due}</p>
            {scheme.addByHand.length > 0 && <p>Add by hand: {scheme.addByHand.join('; ')}.</p>}
            {scheme.sources.map((source) => (
              <p key={source}>
                Source:{' '}
                <a href={source} className="underline" target="_blank" rel="noreferrer">
                  {new URL(source).hostname}
                </a>
              </p>
            ))}
          </div>
          <Card>
            <CardContent className="overflow-x-auto">
              <table className="w-full min-w-[52rem] text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th className="py-2 pr-3 text-left font-normal">Part of pay</th>
                    {periods.map((period) => (
                      <th key={period.start} className="py-2 pl-2 text-right font-normal">
                        {formatCalendarDate(period.start)} – {formatCalendarDate(period.end)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {WAGE_PART_KEYS.map((part) => (
                    <tr
                      key={part}
                      className={`border-b border-dashed ${policy.includedParts.includes(part) ? '' : 'text-muted-foreground'}`}
                    >
                      <td className="py-1.5 pr-3">
                        {WAGE_PARTS[part]}
                        {!policy.includedParts.includes(part) && ' (not counted)'}
                      </td>
                      {periods.map((period) => (
                        <td key={period.start} className="py-1.5 pl-2 text-right tabular-nums">
                          {money(period.breakdown[part])}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr className="border-b-4 border-double font-semibold">
                    <td className="py-2 pr-3">Wages by the definition</td>
                    {periods.map((period) => (
                      <td key={period.start} className="py-2 pl-2 text-right tabular-nums">
                        {money(period.declaredCents)}
                        {period.premiumEstimateCents !== null && (
                          <span className="block text-xs font-normal text-muted-foreground">
                            premium about {money(period.premiumEstimateCents)}
                          </span>
                        )}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </CardContent>
          </Card>
          {periods.map((period) => (
            <div key={period.start} className="rounded-xl border bg-card p-4 text-sm">
              <p className="font-medium">
                Policy year {formatCalendarDate(period.start)} to {formatCalendarDate(period.end)}
              </p>
              {period.recorded ? (
                <div className="mt-2 flex flex-col gap-1">
                  <p>
                    Declared {formatCalendarDate(period.recorded.declaredOn)}: actual{' '}
                    {money(toCents(period.recorded.actualWages))}, estimate for next year{' '}
                    {money(toCents(period.recorded.estimatedWages))}
                    {period.recorded.reference ? `, ${period.recorded.reference}` : ''}
                  </p>
                  <VoidDeclarationForm id={period.recorded.id} />
                </div>
              ) : period.ended ? (
                <details className="mt-2">
                  <summary className="cursor-pointer underline-offset-4 hover:underline">
                    Record the declaration
                  </summary>
                  <div className="mt-2">
                    <RecordDeclarationForm
                      state={policy.state}
                      periodStart={period.start}
                      payslipWages={centsToAmount(period.declaredCents)}
                      today={data.today}
                    />
                  </div>
                </details>
              ) : (
                <p className="mt-1 text-muted-foreground">
                  Running: so far {money(period.declaredCents)} by the definition.
                </p>
              )}
              {period.people.length > 0 && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-muted-foreground">
                    By person ({period.people.length})
                  </summary>
                  <ul className="mt-1 grid gap-1 sm:grid-cols-2">
                    {period.people.map((person) => (
                      <li key={person.employeeId} className="flex justify-between gap-3">
                        <span data-sensitive>{person.name}</span>
                        <span className="tabular-nums">{money(person.declaredCents)}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          ))}
          <details className="no-print rounded-xl border bg-card p-4 text-sm">
            <summary className="cursor-pointer font-medium">Policy settings</summary>
            <div className="mt-3">
              <WorkersCompPolicyForm
                taken={[]}
                initial={{
                  state: policy.state,
                  insurer: policy.insurer ?? '',
                  policyNumber: policy.policyNumber ?? '',
                  periodStartMonth: policy.periodStartMonth,
                  rate: policy.rate ?? '',
                  includedParts: policy.includedParts,
                }}
              />
            </div>
          </details>
        </section>
      ))}

      <Card className="no-print">
        <CardContent className="flex flex-col gap-3">
          <h2 className="font-medium">Add a policy</h2>
          <WorkersCompPolicyForm
            initial={null}
            taken={data.policies.map((row) => row.policy.state)}
          />
        </CardContent>
      </Card>
    </div>
  );
}
