import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { BooksNav } from '@/modules/books/components/books-nav';
import { getBooksSettings } from '@/modules/books/queries';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Financial reports' };

type Report = {
  href: string;
  title: string;
  description: string;
  payroll?: boolean;
  /** Needs books.tax: tax reporting with payee details. */
  tax?: boolean;
};

const GROUPS: { title: string; reports: Report[] }[] = [
  {
    title: 'Financial statements',
    reports: [
      {
        href: '/books/reports/profit-and-loss',
        title: 'Profit and Loss',
        description: 'Income, cost of sales and expenses, and the profit left, for any period.',
      },
      {
        href: '/books/reports/balance-sheet',
        title: 'Balance Sheet',
        description: 'What the business owns and owes on a day, and the owner’s equity.',
      },
      {
        href: '/books/reports/cash-flow',
        title: 'Statement of Cash Flows',
        description: 'Cash in and out by operating, investing and financing, reconciled to profit.',
      },
      {
        href: '/books/reports/trial-balance',
        title: 'Trial Balance',
        description: 'Every account’s debit or credit balance. The totals always agree.',
      },
      {
        href: '/books/reports/general-ledger',
        title: 'General Ledger',
        description: 'Every transaction in every account, with opening and closing balances.',
      },
    ],
  },
  {
    title: 'Running the business',
    reports: [
      {
        href: '/books/reports/aged-receivables',
        title: 'Aged Receivables',
        description: 'What each customer owes, by how long it is overdue.',
      },
      {
        href: '/books/reports/aged-payables',
        title: 'Aged Payables',
        description: 'What you owe each supplier, by when it falls due.',
      },
      {
        href: '/books/reports/payroll',
        title: 'Payroll Summary',
        description: 'Gross wages, PAYG withheld, super and net pay by employee.',
        payroll: true,
      },
    ],
  },
  {
    title: 'Tax',
    reports: [
      {
        href: '/books/bas',
        title: 'Business Activity Statement',
        description: 'Every BAS label worked out from the books, ready to lodge and record.',
      },
      {
        href: '/books/reports/gst',
        title: 'GST Detail',
        description: 'Every taxed transaction behind 1A and 1B, by tax code, on either basis.',
      },
      {
        href: '/books/reports/tpar',
        title: 'Taxable payments annual report',
        description:
          'Contractors paid in building, cleaning, courier, IT and security services, due 28 August.',
        tax: true,
      },
      {
        href: '/books/reports/fbt',
        title: 'Fringe benefits tax',
        description:
          'The FBT return worksheet: benefits by type, FBT payable and reportable amounts, due 21 May.',
        tax: true,
      },
    ],
  },
];

export default async function ReportsPage() {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'books.view');
  if (!(await getBooksSettings(ctx))) redirect('/books');
  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <PageHeader
        title="Financial reports"
        description="Every number links to the transactions behind it."
      />
      <BooksNav current="/books/reports" />
      {GROUPS.map((group) => (
        <section key={group.title} className="flex flex-col gap-3" aria-label={group.title}>
          <h2 className="text-sm font-semibold text-muted-foreground uppercase">{group.title}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {group.reports
              .filter((report) => !report.payroll || hasPermission(ctx, 'books.view_payroll'))
              .filter((report) => !report.tax || hasPermission(ctx, 'books.tax'))
              .map((report) => (
                <Card
                  key={report.href}
                  className="relative transition-colors hover:border-primary/40"
                >
                  <CardContent className="space-y-1">
                    <h3 className="font-medium">
                      <Link href={report.href} className="after:absolute after:inset-0">
                        {report.title}
                      </Link>
                    </h3>
                    <p className="text-sm text-muted-foreground">{report.description}</p>
                  </CardContent>
                </Card>
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}
