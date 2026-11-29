import Link from 'next/link';

import { Card, CardContent } from '@/components/ui/card';
import { formatCalendarDate } from '@/lib/format';

import { formatAmount } from '../labels';
import type { AgedWithControl } from '../report-queries';
import { AGEING_BUCKETS, AGEING_LABELS } from '../statements';
import { ReportNote } from './report-parts';

/**
 * Aged receivables or payables: one row per customer or supplier with its buckets, each document
 * under it, the totals, and how they compare with the control account (ADR-096).
 */
export function AgedReportTable({
  report,
  currency,
  kind,
}: {
  report: AgedWithControl;
  currency: string;
  kind: 'receivables' | 'payables';
}) {
  const money = (value: string) => (value === '0.00' ? '' : formatAmount(value, currency));
  const documentHref = (id: string) =>
    kind === 'receivables' ? `/invoices/${id}` : `/books/bills/${id}`;
  return (
    <>
      <Card>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-3 text-left font-normal">
                  {kind === 'receivables' ? 'Customer' : 'Supplier'}
                </th>
                {AGEING_BUCKETS.map((bucket) => (
                  <th key={bucket} className="py-2 pl-2 text-right font-normal">
                    {AGEING_LABELS[bucket]}
                  </th>
                ))}
                <th className="py-2 pl-2 text-right font-normal">Total</th>
              </tr>
            </thead>
            {report.contacts.length === 0 && (
              <tbody>
                <tr>
                  <td colSpan={7} className="py-6 text-center text-muted-foreground">
                    Nothing owed on {formatCalendarDate(report.asAt)}.
                  </td>
                </tr>
              </tbody>
            )}
            {report.contacts.map((contact) => (
              <tbody key={contact.contact}>
                <tr className="border-b">
                  <th className="py-2 pr-3 text-left font-medium">{contact.contact}</th>
                  {AGEING_BUCKETS.map((bucket) => (
                    <td key={bucket} className="py-2 pl-2 text-right tabular-nums">
                      {money(contact.buckets[bucket])}
                    </td>
                  ))}
                  <td className="py-2 pl-2 text-right font-medium tabular-nums">
                    {money(contact.total)}
                  </td>
                </tr>
                {contact.documents.map((document) => (
                  <tr
                    key={document.id}
                    className="border-b border-dashed text-xs text-muted-foreground"
                  >
                    <td className="py-1 pr-3 pl-4">
                      <Link
                        href={documentHref(document.id)}
                        className="underline-offset-4 hover:underline"
                      >
                        {document.reference}
                      </Link>{' '}
                      · due {formatCalendarDate(document.dueDate)}
                      {document.daysOverdue > 0 && ` · ${document.daysOverdue} days overdue`}
                    </td>
                    {AGEING_BUCKETS.map((bucket) => (
                      <td key={bucket} className="py-1 pl-2 text-right tabular-nums">
                        {document.bucket === bucket ? money(document.balance) : ''}
                      </td>
                    ))}
                    <td />
                  </tr>
                ))}
              </tbody>
            ))}
            <tbody>
              <tr className="border-b-4 border-double font-semibold">
                <td className="py-2 pr-3">Total</td>
                {AGEING_BUCKETS.map((bucket) => (
                  <td key={bucket} className="py-2 pl-2 text-right tabular-nums">
                    {formatAmount(report.totals[bucket], currency)}
                  </td>
                ))}
                <td className="py-2 pl-2 text-right tabular-nums">
                  {formatAmount(report.total, currency)}
                </td>
              </tr>
            </tbody>
          </table>
        </CardContent>
      </Card>
      <dl className="grid gap-1 rounded-xl border bg-card px-4 py-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">On documents</dt>
          <dd className="tabular-nums">{formatAmount(report.total, currency)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">
            {kind === 'receivables' ? 'Accounts receivable' : 'Accounts payable'} in the books
          </dt>
          <dd className="tabular-nums">{formatAmount(report.controlBalance, currency)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Difference</dt>
          <dd
            className={
              report.difference === '0.00'
                ? 'tabular-nums'
                : 'font-medium text-destructive-text tabular-nums'
            }
          >
            {formatAmount(report.difference, currency)}
          </dd>
        </div>
      </dl>
      {report.difference !== '0.00' && (
        <ReportNote>
          A difference usually means amounts owed were entered as opening balances or journals
          rather than as {kind === 'receivables' ? 'invoices' : 'bills'}, or documents dated before
          the books began. The control account is the figure in the Balance Sheet.
        </ReportNote>
      )}
      <ReportNote>
        As at {formatCalendarDate(report.asAt)}, by{' '}
        {report.by === 'due'
          ? 'due date: current is not yet due'
          : 'document date: current is up to 30 days old'}
        . Payments and credits dated after this day are not taken off; voided ones never are.
        {kind === 'receivables'
          ? ' Draft and void invoices are left out.'
          : ' Void bills are left out.'}
      </ReportNote>
    </>
  );
}

export function agedExportRows(report: AgedWithControl) {
  return report.contacts.flatMap((contact) =>
    contact.documents.map((document) => ({
      Contact: contact.contact,
      Reference: document.reference,
      Date: document.date,
      'Due date': document.dueDate,
      'Days overdue': document.daysOverdue,
      Total: document.total,
      'Paid or credited': document.settled,
      Balance: document.balance,
      Bucket: AGEING_LABELS[document.bucket],
    })),
  );
}

/** The ageing choice on both reports. */
export function AgeByField({ by, documentWord }: { by: 'due' | 'date'; documentWord: string }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      Age by
      <select
        name="by"
        defaultValue={by}
        className="h-9 rounded-md border bg-background px-2 text-sm"
      >
        <option value="due">Due date</option>
        <option value="date">{documentWord} date</option>
      </select>
    </label>
  );
}
