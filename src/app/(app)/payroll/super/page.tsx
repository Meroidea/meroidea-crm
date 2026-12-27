import type { Metadata } from 'next';
import Link from 'next/link';
import { z } from 'zod';

import { PageHeader } from '@/components/data/page-header';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { formatCalendarDate, formatMoney } from '@/lib/format';
import { listBankOptions } from '@/modules/books/queries';
import {
  RecordSuperPaymentForm,
  SuperPaymentActions,
} from '@/modules/payroll/components/super-tools';
import type { ContributionState, DueRule } from '@/modules/payroll/payday-super';
import { financialYearOf } from '@/modules/payroll/stp-report';
import { superOverview } from '@/modules/payroll/super-queries';
import { centsToAmount } from '@/modules/roster/rules';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Super payments' };

const params = z.object({ view: z.enum(['open', 'year']).catch('open') });

const STATE: Record<
  ContributionState,
  { label: string; variant: 'default' | 'secondary' | 'outline' | 'destructive' }
> = {
  due: { label: 'Due', variant: 'outline' },
  overdue: { label: 'Overdue', variant: 'destructive' },
  part_paid: { label: 'Part paid', variant: 'outline' },
  part_paid_overdue: { label: 'Part paid, overdue', variant: 'destructive' },
  awaiting_receipt: { label: 'Sent, awaiting the fund', variant: 'secondary' },
  paid_on_time: { label: 'Received on time', variant: 'secondary' },
  paid_late: { label: 'Received late', variant: 'destructive' },
};

const RULE: Record<DueRule, string> = {
  payday: '7 business days',
  first_contribution: 'First contribution: 20 business days',
  quarterly: 'Quarterly (before 1 July 2026)',
};

const METHOD = { clearing_house: 'Clearing house', fund: 'Fund directly', other: 'Other' } as const;

export default async function SuperPage({ searchParams }: PageProps<'/payroll/super'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'payroll.manage');
  const { view } = params.parse(await searchParams);
  const overview = await superOverview(ctx, { view: 'open' });
  const year = financialYearOf(overview.today);
  const listed =
    view === 'open'
      ? overview
      : await superOverview(ctx, { view: 'period', from: year.start, to: year.end });
  const banks =
    hasPermission(ctx, 'books.record') && hasPermission(ctx, 'books.view_payroll')
      ? await listBankOptions(ctx)
      : null;
  const money = (cents: number) => formatMoney(centsToAmount(cents), ctx.tenant.currency);

  return (
    <div className="flex w-full max-w-6xl flex-col gap-5">
      <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
        <Link href="/payroll" className="underline-offset-4 hover:underline">
          Payroll
        </Link>{' '}
        / Super payments
      </nav>
      <PageHeader
        title="Super payments"
        description="Super Guarantee and salary sacrificed to super, from released payslips, and when each must reach the fund."
      />

      <Notice tone="info" title="When super is due" dismissible>
        Since 1 July 2026 (Payday Super) super must be received by the employee’s fund within 7
        business days of payday, or 20 business days for a new employee’s first contribution. Due
        dates here skip weekends and the public holidays every state keeps; a state holiday may give
        you a day more, never less. Late or short contributions attract the Super Guarantee charge.
        Meroidea records payments; it does not send super or SuperStream data yet.
      </Notice>

      <dl className="grid gap-2 rounded-xl border bg-card px-4 py-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">Still owed</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {money(overview.totals.outstandingCents)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Overdue</dt>
          <dd
            className={`text-lg font-semibold tabular-nums ${overview.totals.overdueCents > 0 ? 'text-destructive' : ''}`}
          >
            {money(overview.totals.overdueCents)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Due in the next 7 days</dt>
          <dd className="text-lg font-semibold tabular-nums">
            {money(overview.totals.dueSoonCents)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Sent, awaiting the fund</dt>
          <dd className="text-lg font-semibold tabular-nums">{overview.counts.awaitingReceipt}</dd>
        </div>
      </dl>

      <Card>
        <CardContent className="flex flex-col gap-3">
          <h2 className="text-base font-semibold">Record a super payment</h2>
          <RecordSuperPaymentForm
            today={overview.today}
            banks={banks}
            open={overview.contributions.map((item) => ({
              payslipId: item.payslipId,
              employeeName: item.employeeName,
              paidLabel: formatCalendarDate(item.paymentDate),
              dueLabel: formatCalendarDate(item.due),
              outstanding: centsToAmount(item.outstandingCents),
            }))}
          />
        </CardContent>
      </Card>

      <section aria-labelledby="contributions" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="contributions" className="text-base font-semibold">
            {view === 'open' ? 'Owed or awaiting the fund' : `Every payday in ${year.label}`}
          </h2>
          <nav aria-label="Which super" className="flex gap-3 text-sm">
            <Link
              href="/payroll/super"
              aria-current={view === 'open' ? 'page' : undefined}
              className="underline-offset-4 hover:underline aria-[current=page]:font-semibold"
            >
              Open
            </Link>
            <Link
              href="/payroll/super?view=year"
              aria-current={view === 'year' ? 'page' : undefined}
              className="underline-offset-4 hover:underline aria-[current=page]:font-semibold"
            >
              This financial year
            </Link>
          </nav>
        </div>
        <Card>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[48rem] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-3 text-left font-normal">Employee</th>
                  <th className="py-2 pl-2 text-left font-normal">Payday</th>
                  <th className="py-2 pl-2 text-right font-normal">Super Guarantee</th>
                  <th className="py-2 pl-2 text-right font-normal">Salary sacrifice</th>
                  <th className="py-2 pl-2 text-right font-normal">Still owed</th>
                  <th className="py-2 pl-2 text-left font-normal">Must reach the fund by</th>
                  <th className="py-2 pl-2 text-left font-normal">Status</th>
                </tr>
              </thead>
              <tbody>
                {listed.contributions.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-muted-foreground">
                      {view === 'open' ? 'Nothing owed.' : 'No super on payslips this year.'}
                    </td>
                  </tr>
                )}
                {listed.contributions.map((item) => (
                  <tr key={item.payslipId} className="border-b border-dashed align-top">
                    <td className="py-1.5 pr-3" data-sensitive>
                      {item.employeeName}
                    </td>
                    <td className="py-1.5 pl-2">{formatCalendarDate(item.paymentDate)}</td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {money(item.superGuaranteeCents)}
                    </td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {money(item.salarySacrificeCents)}
                    </td>
                    <td className="py-1.5 pl-2 text-right tabular-nums">
                      {money(item.outstandingCents)}
                    </td>
                    <td className="py-1.5 pl-2">
                      {formatCalendarDate(item.due)}
                      <span className="block text-xs text-muted-foreground">{RULE[item.rule]}</span>
                    </td>
                    <td className="py-1.5 pl-2">
                      <Badge variant={STATE[item.state].variant}>{STATE[item.state].label}</Badge>
                      {item.state === 'paid_late' && (
                        <span className="block text-xs text-destructive">
                          {item.daysLate} business day{item.daysLate === 1 ? '' : 's'} late
                        </span>
                      )}
                      {item.state === 'awaiting_receipt' && item.due < overview.today && (
                        <span className="block text-xs text-destructive">
                          Past the due date: confirm when the fund received it
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="payments" className="flex flex-col gap-2">
        <h2 id="payments" className="text-base font-semibold">
          Payments recorded
        </h2>
        <Card>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[48rem] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-3 text-left font-normal">Sent</th>
                  <th className="py-2 pl-2 text-left font-normal">Fund received</th>
                  <th className="py-2 pl-2 text-left font-normal">Through</th>
                  <th className="py-2 pl-2 text-left font-normal">Reference</th>
                  <th className="py-2 pl-2 text-right font-normal">Amount</th>
                  <th className="py-2 pl-2 text-left font-normal">Books</th>
                  <th className="py-2 pl-2 text-left font-normal" />
                </tr>
              </thead>
              <tbody>
                {overview.payments.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-muted-foreground">
                      No super payments recorded yet.
                    </td>
                  </tr>
                )}
                {overview.payments.map((payment) => (
                  <tr
                    key={payment.id}
                    className={`border-b border-dashed align-top ${payment.voidedAt ? 'text-muted-foreground' : ''}`}
                  >
                    <td className="py-1.5 pr-3">{formatCalendarDate(payment.sentOn)}</td>
                    <td className="py-1.5 pl-2">
                      {payment.receivedOn
                        ? formatCalendarDate(payment.receivedOn)
                        : 'Not confirmed'}
                    </td>
                    <td className="py-1.5 pl-2">{METHOD[payment.method]}</td>
                    <td className="py-1.5 pl-2">{payment.reference ?? '—'}</td>
                    <td
                      className={`py-1.5 pl-2 text-right tabular-nums ${payment.voidedAt ? 'line-through' : ''}`}
                    >
                      {money(payment.amountCents)}
                      <span className="block text-xs text-muted-foreground">
                        {payment.payslips} payday{payment.payslips === 1 ? '' : 's'}
                      </span>
                    </td>
                    <td className="py-1.5 pl-2">
                      {payment.inBooks === null ? '—' : payment.inBooks ? 'Recorded' : 'Not yet'}
                    </td>
                    <td className="py-1.5 pl-2">
                      {payment.voidedAt ? (
                        <span className="text-xs">Voided: {payment.voidReason}</span>
                      ) : (
                        <SuperPaymentActions
                          paymentId={payment.id}
                          sentOn={payment.sentOn}
                          today={overview.today}
                          canMarkReceived={payment.receivedOn === null}
                          banks={payment.inBooks === false ? banks : null}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
