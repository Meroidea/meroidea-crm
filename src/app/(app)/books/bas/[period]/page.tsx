import { AlertTriangle, ArrowLeft, Info, OctagonAlert } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/data/page-header';
import { PrintButton } from '@/components/data/print-button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { zonedToday } from '@/lib/dates';
import { formatCalendarDate, formatDateTime } from '@/lib/format';
import { MeroAIBasReview } from '@/modules/ai/components/meroai-books';
import {
  GST_BASIS_LABELS,
  LABEL_NAMES,
  REPORTING_METHOD_LABELS,
  VARIATION_REASONS,
  gstLabelsFor,
  statementName,
  type BasCheck,
  type BasLabel,
} from '@/modules/books/bas';
import { getBasStatement, type BasStatementItem } from '@/modules/books/bas-queries';
import {
  BasAdjustmentsForm,
  LodgeBasForm,
  VoidBasForm,
} from '@/modules/books/components/bas-tools';
import { BooksNav } from '@/modules/books/components/books-nav';
import { ReportExport } from '@/modules/books/components/books-tools';
import { formatAmount } from '@/modules/books/labels';
import { toCents } from '@/modules/books/money';
import type { BasManualValues } from '@/modules/books/schemas';

type ManualField = {
  key: keyof BasManualValues;
  label: string;
  hint?: string;
  options?: { value: string; label: string }[];
};

/** Every reason code on the form (G24 and T4) applies to PAYG instalments. */
const PAYG_REASONS = VARIATION_REASONS.map((reason) => ({
  value: reason.code,
  label: `${reason.code} · ${reason.label}`,
}));
import { isAiConfigured } from '@/server/ai';
import { hasPermission, requirePermission, requireTenantContext } from '@/server/context';

export const metadata: Metadata = { title: 'Activity statement' };

const GROUPS: { key: string; title: string }[] = [
  { key: 'G1', title: 'Taxable sales' },
  { key: 'G1+G3', title: 'GST-free sales (G3)' },
  { key: 'G1+G2', title: 'Export sales (G2)' },
  { key: 'G1+G4', title: 'Input taxed sales (G4)' },
  { key: 'G10', title: 'Capital purchases (G10)' },
  { key: 'G10+G14', title: 'Capital purchases without GST (G10, G14)' },
  { key: 'G11', title: 'Purchases with GST (G11)' },
  { key: 'G11+G14', title: 'Purchases without GST in the price (G11, G14)' },
  { key: 'uncoded', title: 'Left off the statement: no tax code' },
];

const CHECK_ICON = { error: OctagonAlert, warning: AlertTriangle, info: Info } as const;

export default async function BasStatementPage({ params }: PageProps<'/books/bas/[period]'>) {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'books.view');
  const { period: key } = await params;
  const statement = await getBasStatement(ctx, key);
  if (!statement) notFound();

  const today = zonedToday(ctx.tenant.timezone);
  const lodged = statement.saved?.status === 'lodged';
  const canPrepare = hasPermission(ctx, 'books.tax');
  const currency = statement.currency;
  const dollars = (value: string) =>
    value === ''
      ? 'Hidden'
      : new Intl.NumberFormat('en-AU', {
          style: 'currency',
          currency,
          maximumFractionDigits: 0,
        }).format(Number(value));
  const money = (value: string) => formatAmount(value, currency);
  const l = statement.labels;
  const net = Number(statement.netPayable);
  // Only what this statement carries is shown (ADR-101): an IAS has no GST, a BAS beside monthly
  // IASs has one month's withholding, and instalments sit on the quarter's statement.
  const carries = statement.statement;
  const settings = {
    ...statement.settings,
    gstRegistered: statement.settings.gstRegistered && carries.gst,
    paygWithholding: statement.settings.paygWithholding && carries.withholdingFrom !== null,
    paygInstalments: carries.instalments ? statement.settings.paygInstalments : ('none' as const),
    fuelTaxCredits: statement.settings.fuelTaxCredits && carries.gst,
    wineEqualisationTax: statement.settings.wineEqualisationTax && carries.gst,
    luxuryCarTax: statement.settings.luxuryCarTax && carries.gst,
    fbtInstalments: statement.settings.fbtInstalments && carries.fbt,
  };
  const name = statementName(carries.form, carries.frequency);
  const partialWithholding =
    carries.withholdingFrom !== null && carries.withholdingFrom !== statement.period.start;
  const blocking = statement.checks.find((check) => check.severity === 'error');
  const warnings = statement.checks.filter((check) => check.severity === 'warning').length;

  const row = (label: BasLabel) => (
    <div key={label} className="flex items-baseline justify-between gap-3 py-1.5">
      <dt className="text-sm">
        <span className="mr-2 inline-block w-9 font-mono text-xs font-semibold text-primary">
          {label}
        </span>
        {LABEL_NAMES[label]}
      </dt>
      <dd className="tabular-nums">{dollars(l[label])}</dd>
    </div>
  );

  const groups = GROUPS.map((group) => {
    const items = statement.items.filter((item) => item.labels.join('+') === group.key);
    return {
      ...group,
      items,
      gross: items.reduce((sum, item) => sum + toCents(item.gross), 0n),
      gst: items.reduce((sum, item) => sum + toCents(item.gst), 0n),
    };
  }).filter((group) => group.items.length > 0);

  const manualSections = adjustmentSections(settings, statement.payrollVisible);

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <Link
        href="/books/bas"
        className="no-print flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4" /> All statements
      </Link>
      <PageHeader
        title={`${name} ${statement.period.label}`}
        description={`${formatCalendarDate(statement.period.start)} – ${formatCalendarDate(statement.period.end)}${carries.gst ? ` · ${GST_BASIS_LABELS[statement.basis]}` : ''} · due ${formatCalendarDate(statement.period.dueDate)}`}
      />
      <div className="no-print flex flex-wrap items-center gap-2">
        <Badge variant={lodged ? 'default' : statement.saved ? 'secondary' : 'outline'}>
          {lodged ? 'Lodged' : statement.saved ? 'Draft' : 'Not started'}
        </Badge>
        {carries.gst && (
          <span className="text-sm text-muted-foreground">
            {REPORTING_METHOD_LABELS[statement.reportingMethod]}
          </span>
        )}
        <div className="ml-auto flex gap-2">
          <PrintButton />
          {hasPermission(ctx, 'books.export') && (
            <ReportExport
              report={{ report: 'bas', from: statement.period.start, to: statement.period.end }}
              fileName={`bas-${statement.period.key}.csv`}
              rows={exportRows(statement.items, l)}
            />
          )}
        </div>
      </div>
      <BooksNav current="/books/bas" />

      {/* Who and what this statement is for, as the ATO's own printouts show it. */}
      <dl className="grid gap-x-6 gap-y-1 rounded-xl border bg-card px-4 py-3 text-sm sm:grid-cols-2">
        <Detail label="Business">
          {ctx.tenant.legalName ?? ctx.tenant.name}
          {ctx.tenant.legalName && ctx.tenant.legalName !== ctx.tenant.name
            ? ` (trading as ${ctx.tenant.name})`
            : ''}
        </Detail>
        <Detail label="ABN">{ctx.tenant.businessNumber ?? 'Not recorded'}</Detail>
        <Detail label="Period">
          {formatCalendarDate(statement.period.start)} – {formatCalendarDate(statement.period.end)}
        </Detail>
        {carries.gst && (
          <Detail label="GST accounting method">
            {statement.basis === 'cash' ? 'Cash' : 'Non-cash (accruals)'}
          </Detail>
        )}
        <Detail label={lodged ? 'Payment due date' : 'Form and payment due on'}>
          {formatCalendarDate(statement.period.dueDate)}
        </Detail>
        {lodged && statement.saved && (
          <>
            <Detail label="Date lodged">{formatCalendarDate(statement.saved.lodgedOn)}</Detail>
            <Detail label="Receipt ID">{statement.saved.atoReference ?? 'Not recorded'}</Detail>
            <Detail label="Document ID">{statement.saved.atoDocumentId ?? 'Not recorded'}</Detail>
          </>
        )}
      </dl>
      {!ctx.tenant.businessNumber && (
        <Notice tone="warning">
          This business has no ABN recorded. Ask the platform owner to add it: a statement without
          the ABN is not accepted as evidence.
        </Notice>
      )}

      {statement.previousUnlodged && (
        <Notice tone="warning">
          The statement before this one has not been recorded as lodged. Lodge statements in order,
          so anything entered late is carried to the right one.
        </Notice>
      )}
      {statement.recomputedDiffers && (
        <Notice tone="warning">
          Working this statement out again from the books gives different labels from those recorded
          as lodged. The lodged figures are shown.
        </Notice>
      )}
      {statement.late && !lodged && (
        <Notice tone="info">
          Includes entries dated up to {formatCalendarDate(statement.late.until)} that were made
          after the last statement was lodged ({formatDateTime(ctx, statement.late.since)}).
        </Notice>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <Card>
          <CardContent className="flex flex-col gap-4">
            <h2 className="font-medium">The statement</h2>
            {settings.gstRegistered && (
              <section aria-labelledby="gst-heading">
                <h3
                  id="gst-heading"
                  className="text-xs font-semibold text-muted-foreground uppercase"
                >
                  Goods and services tax
                </h3>
                <dl className="divide-y">
                  {gstLabelsFor(statement.reportingMethod).map(row)}
                  <div className="flex items-baseline justify-between gap-3 py-1.5">
                    <dt className="text-sm text-muted-foreground">
                      Does the amount shown at G1 include GST?
                    </dt>
                    <dd>Yes</dd>
                  </div>
                  {row('1A')}
                  {row('1B')}
                </dl>
              </section>
            )}
            {settings.paygWithholding && (
              <section aria-labelledby="payg-heading">
                <h3
                  id="payg-heading"
                  className="text-xs font-semibold text-muted-foreground uppercase"
                >
                  PAYG tax withheld
                </h3>
                {partialWithholding && carries.withholdingFrom && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    For {formatCalendarDate(carries.withholdingFrom)} to{' '}
                    {formatCalendarDate(statement.period.end)} only: the months before were on their
                    own IASs.
                  </p>
                )}
                <dl className="divide-y">
                  {/* In the form's own order (NAT 4189). */}
                  {row('W1')}
                  {row('W2')}
                  {row('W4')}
                  {row('W3')}
                  {row('W5')}
                </dl>
              </section>
            )}
            {settings.paygInstalments !== 'none' && (
              <section aria-labelledby="pi-heading">
                <h3
                  id="pi-heading"
                  className="text-xs font-semibold text-muted-foreground uppercase"
                >
                  PAYG income tax instalment
                </h3>
                <dl className="divide-y">
                  {settings.paygInstalments === 'amount' ? (
                    <>
                      {row('T7')}
                      {l.T9 !== '0' && (
                        <>
                          {row('T8')}
                          {row('T9')}
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      {row('T1')}
                      {row('T11')}
                    </>
                  )}
                </dl>
              </section>
            )}
            <section aria-labelledby="summary-heading">
              <h3
                id="summary-heading"
                className="text-xs font-semibold text-muted-foreground uppercase"
              >
                Summary
              </h3>
              <dl className="divide-y">
                {settings.wineEqualisationTax && (
                  <>
                    {row('1C')}
                    {row('1D')}
                  </>
                )}
                {settings.luxuryCarTax && (
                  <>
                    {row('1E')}
                    {row('1F')}
                  </>
                )}
                {(settings.wineEqualisationTax || settings.luxuryCarTax) && (
                  <>
                    {row('2A')}
                    {row('2B')}
                    <div className="flex items-baseline justify-between gap-3 py-1.5">
                      <dt className="text-sm">
                        <span className="mr-2 inline-block w-9 font-mono text-xs font-semibold text-primary">
                          3
                        </span>
                        {Number(l['2A']) >= Number(l['2B'])
                          ? 'GST net amount (2A − 2B)'
                          : 'GST net credit (2B − 2A)'}
                      </dt>
                      <dd className="tabular-nums">{dollars(l['3'])}</dd>
                    </div>
                  </>
                )}
                {settings.paygWithholding && row('4')}
                {settings.paygInstalments !== 'none' && (
                  <>
                    {row('5A')}
                    {row('5B')}
                  </>
                )}
                {settings.fbtInstalments && (
                  <>
                    {row('6A')}
                    {row('6B')}
                  </>
                )}
                {l['7'] !== '0' && row('7')}
                {settings.fuelTaxCredits && (
                  <>
                    {row('7C')}
                    {row('7D')}
                  </>
                )}
                {row('8A')}
                {row('8B')}
                <div className="flex items-baseline justify-between gap-3 py-1.5">
                  <dt className="text-sm text-muted-foreground">Is 8A more than 8B?</dt>
                  <dd>{net > 0 ? 'Yes' : 'No'}</dd>
                </div>
              </dl>
              <div className="mt-3 flex items-baseline justify-between rounded-lg bg-primary/5 px-3 py-3">
                <span className="font-medium">
                  <span className="mr-2 font-mono text-xs font-semibold text-primary">9</span>
                  {net >= 0 ? 'Payable to the ATO' : 'Refund from the ATO'}
                </span>
                <span className="text-xl font-semibold tabular-nums">{dollars(l['9'])}</span>
              </div>
            </section>
            {!statement.payrollVisible && settings.paygWithholding && (
              <p className="text-xs text-muted-foreground">
                Wages and tax withheld are hidden from you, so label 9 here leaves them out.
              </p>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-5">
          <Card>
            <CardContent className="flex flex-col gap-3">
              <h2 className="font-medium">{lodged ? 'Checks' : 'Before you lodge'}</h2>
              {statement.checks.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {carries.gst
                    ? 'Nothing stands out: every taxed line matches its code’s rate and the GST account agrees with the statement.'
                    : 'Nothing stands out.'}
                </p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {statement.checks.map((check) => (
                    <CheckItem key={check.code} check={check} items={statement.items} />
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          {hasPermission(ctx, 'ai.use') && (
            <MeroAIBasReview periodKey={statement.period.key} available={isAiConfigured()} />
          )}
        </div>
      </div>

      {carries.gst && (
        <Card>
          <CardContent className="flex flex-col gap-3">
            <section aria-labelledby="worksheet-heading">
              <h2 id="worksheet-heading" className="font-medium">
                GST calculation worksheet
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                1A and 1B use the GST recorded on each line (the ATO&apos;s accounts method):{' '}
                {money(statement.exact.gstOnSales)} on sales and{' '}
                {money(statement.exact.gstOnPurchases)} on purchases, before cents are left off. The
                worksheet&apos;s one-eleventh figures are beside them for comparison.
              </p>
              <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
                <li>The GST amounts have been calculated using the accounts method.</li>
                <li>Amounts for G labels are GST inclusive.</li>
              </ul>
              <dl className="mt-2 grid gap-x-8 sm:grid-cols-2">
                <div className="divide-y">
                  {(['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9'] as const).map(row)}
                </div>
                <div className="divide-y">
                  {(
                    [
                      'G10',
                      'G11',
                      'G12',
                      'G13',
                      'G14',
                      'G15',
                      'G16',
                      'G17',
                      'G18',
                      'G19',
                      'G20',
                    ] as const
                  ).map(row)}
                </div>
              </dl>
            </section>
          </CardContent>
        </Card>
      )}

      {!lodged && canPrepare && (
        <Card className="no-print">
          <CardContent className="flex flex-col gap-4">
            <div className="space-y-1">
              <h2 className="font-medium">What the books cannot know</h2>
              <p className="text-sm text-muted-foreground">
                Amounts in dollars and cents, including GST where it says so. Leave blank what does
                not apply.
              </p>
            </div>
            <BasAdjustmentsForm
              periodKey={statement.period.key}
              manual={statement.saved?.manual ?? {}}
              notes={statement.saved?.notes ?? null}
              sections={manualSections}
            />
          </CardContent>
        </Card>
      )}

      {lodged && statement.saved ? (
        <Card>
          <CardContent className="flex flex-col gap-3">
            <h2 className="font-medium">Lodged</h2>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <dt className="text-muted-foreground">Lodged with the ATO on</dt>
              <dd>{formatCalendarDate(statement.saved.lodgedOn)}</dd>
              <dt className="text-muted-foreground">Recorded by</dt>
              <dd>
                {statement.saved.lodgedByName ?? 'A former member'}
                {statement.saved.lodgedAt && `, ${formatDateTime(ctx, statement.saved.lodgedAt)}`}
              </dd>
              {statement.saved.atoReference && (
                <>
                  <dt className="text-muted-foreground">Receipt ID</dt>
                  <dd>{statement.saved.atoReference}</dd>
                </>
              )}
              {statement.saved.atoDocumentId && (
                <>
                  <dt className="text-muted-foreground">Document ID</dt>
                  <dd>{statement.saved.atoDocumentId}</dd>
                </>
              )}
              <dt className="text-muted-foreground">Settlement</dt>
              <dd>
                {statement.saved.settlementEntryId ? (
                  <Link
                    className="underline-offset-4 hover:underline"
                    href={`/books/entries/${statement.saved.settlementEntryId}`}
                  >
                    View the settlement entry
                  </Link>
                ) : (
                  'None posted'
                )}
              </dd>
            </dl>
            {statement.saved.notes && (
              <p className="text-sm whitespace-pre-line text-muted-foreground">
                {statement.saved.notes}
              </p>
            )}
            {canPrepare && (
              <div className="no-print">
                <VoidBasForm id={statement.saved.id} />
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        canPrepare && (
          <Card className="no-print">
            <CardContent className="flex flex-col gap-4">
              <div className="space-y-1">
                <h2 className="font-medium">Record as lodged</h2>
                <p className="text-sm text-muted-foreground">
                  After you lodge with the ATO, record it here with the figures above.
                </p>
              </div>
              <LodgeBasForm
                periodKey={statement.period.key}
                expectedNet={statement.netPayable}
                today={today}
                periodStart={statement.period.start}
                warnings={warnings}
                gst={carries.gst}
                blocked={
                  blocking
                    ? blocking.message
                    : statement.period.end >= today
                      ? `The period is still running. Record it after ${formatCalendarDate(statement.period.end)}.`
                      : null
                }
              />
            </CardContent>
          </Card>
        )
      )}

      {statement.voided.length > 0 && (
        <Card>
          <CardContent className="flex flex-col gap-2 text-sm">
            <h2 className="font-medium">Voided lodgement records</h2>
            <ul className="list-disc pl-5 text-muted-foreground">
              {statement.voided.map((record) => (
                <li key={record.id}>
                  Lodged {formatCalendarDate(record.lodgedOn)}, voided{' '}
                  {formatDateTime(ctx, record.voidedAt)}
                  {record.reason && `: ${record.reason}`}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {carries.gst && (
        <Card>
          <CardContent className="flex flex-col gap-3">
            <h2 className="font-medium">Transactions behind the figures</h2>
            {groups.length === 0 ? (
              <p className="text-sm text-muted-foreground">No taxed transactions in this period.</p>
            ) : (
              groups.map((group) => (
                <details key={group.key} className="rounded-lg border">
                  <summary className="flex cursor-pointer flex-wrap items-baseline justify-between gap-2 px-3 py-2">
                    <span className="font-medium">
                      {group.title}{' '}
                      <span className="text-sm font-normal text-muted-foreground">
                        · {group.items.length}
                      </span>
                    </span>
                    <span className="text-sm tabular-nums">
                      {money(formatCentsLocal(group.gross))}
                      {group.gst !== 0n && (
                        <span className="text-muted-foreground">
                          {' '}
                          · GST {money(formatCentsLocal(group.gst))}
                        </span>
                      )}
                    </span>
                  </summary>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="text-left text-xs text-muted-foreground">
                        <tr>
                          <th className="px-3 py-1 font-normal">Date</th>
                          <th className="px-3 py-1 font-normal">Entry</th>
                          <th className="px-3 py-1 font-normal">Account</th>
                          <th className="px-3 py-1 font-normal">Code</th>
                          <th className="px-3 py-1 text-right font-normal">Including GST</th>
                          <th className="px-3 py-1 text-right font-normal">GST</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {group.items.map((item, index) => (
                          <tr key={`${item.entryId}-${index}`}>
                            <td className="px-3 py-1.5 whitespace-nowrap">
                              {formatCalendarDate(item.date)}
                              {item.late && (
                                <Badge variant="outline" className="ml-1">
                                  Late
                                </Badge>
                              )}
                            </td>
                            <td className="px-3 py-1.5">
                              <Link
                                href={`/books/entries/${item.entryId}`}
                                className="underline-offset-4 hover:underline"
                              >
                                #{item.entryNumber} {item.description}
                              </Link>
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap">
                              {item.accountCode} · {item.accountName}
                            </td>
                            <td className="px-3 py-1.5">{item.taxCode ?? '—'}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">
                              {money(item.gross)}
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums">
                              {money(item.gst)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              ))
            )}
            {statement.itemsTruncated && (
              <p className="text-xs text-muted-foreground">
                Only the first 3,000 lines are listed; the labels include every line.
              </p>
            )}
          </CardContent>
        </Card>
      )}
      <p className="border-t pt-3 text-xs text-muted-foreground">
        Prepared in Meroidea from the business&apos;s books for its records. This is not the
        ATO&apos;s form and cannot be lodged on paper: lodge online through Online services for
        business, SBR-enabled software or a registered agent.
        {lodged
          ? ' Recorded as lodged with the receipt and document details above.'
          : ' Not yet recorded as lodged.'}
      </p>
    </div>
  );
}

function formatCentsLocal(cents: bigint): string {
  const sign = cents < 0n ? '-' : '';
  const size = cents < 0n ? -cents : cents;
  return `${sign}${size / 100n}.${String(size % 100n).padStart(2, '0')}`;
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3 py-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

function Notice({ tone, children }: { tone: 'warning' | 'info'; children: React.ReactNode }) {
  return (
    <p
      role={tone === 'warning' ? 'alert' : 'status'}
      className={
        tone === 'warning'
          ? 'rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive-text'
          : 'rounded-md bg-primary/5 px-3 py-2 text-sm'
      }
    >
      {children}
    </p>
  );
}

function CheckItem({ check, items }: { check: BasCheck; items: BasStatementItem[] }) {
  const Icon = CHECK_ICON[check.severity];
  const numbers = new Map(items.map((item) => [item.entryId, item.entryNumber]));
  return (
    <li className="flex gap-2 text-sm">
      <Icon
        aria-hidden
        className={
          check.severity === 'info'
            ? 'mt-0.5 size-4 shrink-0 text-muted-foreground'
            : 'mt-0.5 size-4 shrink-0 text-destructive-text'
        }
      />
      <div className="min-w-0">
        <p>{check.message}</p>
        {check.entryIds.length > 0 && (
          <p className="mt-1 flex flex-wrap gap-x-2 text-xs">
            {check.entryIds.slice(0, 12).map((id) => (
              <Link key={id} href={`/books/entries/${id}`} className="underline underline-offset-2">
                #{numbers.get(id) ?? 'entry'}
              </Link>
            ))}
            {check.entryIds.length > 12 && (
              <span className="text-muted-foreground">and {check.entryIds.length - 12} more</span>
            )}
          </p>
        )}
      </div>
    </li>
  );
}

function adjustmentSections(
  settings: {
    gstRegistered: boolean;
    paygWithholding: boolean;
    paygInstalments: 'none' | 'amount' | 'rate';
    fuelTaxCredits: boolean;
    wineEqualisationTax: boolean;
    luxuryCarTax: boolean;
    fbtInstalments: boolean;
  },
  payrollVisible: boolean,
): { title: string; fields: ManualField[] }[] {
  const sections: { title: string; fields: ManualField[] }[] = [];
  if (settings.gstRegistered) {
    sections.push({
      title: 'GST adjustments',
      fields: [
        { key: 'g7', label: 'G7 Sales adjustments', hint: 'Including GST; negative to reduce' },
        {
          key: 'g18',
          label: 'G18 Purchase adjustments',
          hint: 'Including GST; negative to reduce',
        },
        {
          key: 'g15',
          label: 'G15 Private or non-deductible purchases',
          hint: 'Including GST: takes its GST off 1B',
        },
        { key: 'g13', label: 'G13 Purchases for input taxed sales', hint: 'Worksheet only' },
      ],
    });
  }
  if (settings.paygWithholding && payrollVisible) {
    sections.push({
      title: 'PAYG withholding',
      fields: [
        { key: 'w1Other', label: 'Wages paid outside Meroidea payroll' },
        { key: 'w2Other', label: 'Tax withheld from those wages' },
        { key: 'w4', label: 'W4 Withheld where no ABN was quoted' },
        { key: 'w3', label: 'W3 Other amounts withheld' },
      ],
    });
  }
  if (settings.paygInstalments === 'amount') {
    sections.push({
      title: 'PAYG instalment',
      fields: [
        { key: 't7', label: 'T7 Instalment amount', hint: 'Blank uses the amount in settings' },
        {
          key: 't8',
          label: 'T8 Estimated tax for the year',
          hint: 'Only when varying: complete T8, T9 and T4',
        },
        { key: 't9', label: 'T9 Varied amount for the quarter', hint: 'Goes to 5A instead of T7' },
        { key: 't4', label: 'T4 Reason code for variation', options: PAYG_REASONS },
        { key: 'b5', label: '5B Credit from a variation' },
      ],
    });
  } else if (settings.paygInstalments === 'rate') {
    sections.push({
      title: 'PAYG instalment',
      fields: [
        {
          key: 't1',
          label: 'T1 Instalment income',
          hint: 'Business and investment income, excluding GST',
        },
        { key: 't3', label: 'T3 New varied rate %', hint: 'Blank uses the rate in settings (T2)' },
        { key: 't4', label: 'T4 Reason code for variation', options: PAYG_REASONS },
        { key: 'b5', label: '5B Credit from a variation' },
      ],
    });
  }
  const other: ManualField[] = [];
  if (settings.wineEqualisationTax) {
    other.push({ key: 'c1', label: '1C Wine equalisation tax' });
    other.push({ key: 'd1', label: '1D WET refundable' });
  }
  if (settings.luxuryCarTax) {
    other.push({ key: 'e1', label: '1E Luxury car tax' });
    other.push({ key: 'f1', label: '1F LCT refundable' });
  }
  if (settings.fbtInstalments) {
    other.push({ key: 'a6', label: '6A FBT instalment' });
    other.push({ key: 'b6', label: '6B FBT variation credit' });
  }
  if (settings.fuelTaxCredits) {
    other.push({ key: 'd7', label: '7D Fuel tax credit' });
    other.push({ key: 'c7', label: '7C Fuel tax credit over claim' });
  }
  other.push({ key: 'a7', label: '7 Deferred company/fund instalment' });
  sections.push({ title: 'Other taxes and credits', fields: other });
  return sections;
}

function exportRows(items: BasStatementItem[], labels: Record<BasLabel, string>) {
  const lines = items.map((item) => ({
    Date: item.date,
    Entry: item.entryNumber,
    Description: item.description,
    Account: `${item.accountCode} ${item.accountName}`,
    'Tax code': item.taxCode,
    Labels: item.labels.join(' '),
    'Including GST': item.gross,
    GST: item.gst,
    Late: item.late ? 'yes' : '',
  }));
  const summary = (Object.keys(labels) as BasLabel[])
    .filter((label) => labels[label] !== '')
    .map((label) => ({
      Date: '',
      Entry: '',
      Description: `${label} ${LABEL_NAMES[label]}`,
      Account: '',
      'Tax code': '',
      Labels: label,
      'Including GST': labels[label],
      GST: '',
      Late: '',
    }));
  return [...summary, ...lines];
}
