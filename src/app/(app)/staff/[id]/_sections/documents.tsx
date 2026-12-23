import { ExternalLink } from 'lucide-react';
import Link from 'next/link';

import { StackedTable } from '@/components/data/stacked-table';
import { Badge } from '@/components/ui/badge';
import { Notice } from '@/components/ui/notice';
import { formatCalendarDate, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { checkOffer, EMPLOYMENT_TYPE_LABELS } from '@/modules/hiring/compliance';
import { ContractActions } from '@/modules/hiring/components/contract-actions';
import { ContractBody } from '@/modules/hiring/components/contract-body';
import { DOCUMENT_TABS, type DocumentTab } from '@/modules/hiring/staff-schemas';
import type { ContractStatus, ContractSummary, EmployeeDetail } from '@/modules/hiring/types';
import { staffDocumentState, TAB_CATEGORIES } from '@/modules/staff-files/catalog';
import { DocumentList } from '@/modules/staff-files/components/document-list';
import { StaffNotes } from '@/modules/staff-files/components/staff-notes';
import { listStaffNotes, type StaffDocumentRow } from '@/modules/staff-files/queries';
import type { TenantContext } from '@/server/context';

import { Nothing, Panel, Warnings } from './parts';

const TAB_LABELS: Record<DocumentTab, string> = {
  contracts: 'Contracts',
  files: 'Documents',
  qualifications: 'Qualifications',
  notes: 'Notes',
};

const CONTRACT_STATUS: Record<ContractStatus, string> = {
  draft: 'Draft, not sent',
  sent: 'Awaiting acceptance',
  accepted: 'Accepted',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
};

/** What happened to a contract, in order. Only what was recorded at the time is listed. */
function SigningLog({ ctx, contract }: { ctx: TenantContext; contract: ContractSummary }) {
  const events: [string, Date][] = [['Created', contract.createdAt]];
  if (contract.sentAt) {
    events.push([contract.sentByName ? `Sent by ${contract.sentByName}` : 'Sent', contract.sentAt]);
  }
  if (contract.viewedAt) events.push(['First opened by the staff member', contract.viewedAt]);
  if (contract.acceptedAt) {
    events.push([
      `Accepted by ${contract.acceptedName ?? 'the staff member'}${contract.acceptedIp ? ` from IP address ${contract.acceptedIp}` : ''}`,
      contract.acceptedAt,
    ]);
  }
  if (contract.declinedAt) events.push(['Declined by the staff member', contract.declinedAt]);
  return (
    <ol className="border-l-2 pl-4 text-sm">
      {events
        .sort((a, b) => a[1].getTime() - b[1].getTime())
        .map(([what, when]) => (
          <li key={what} className="relative py-1.5">
            <span
              aria-hidden
              className="absolute top-3 -left-[1.3rem] size-2 rounded-full bg-primary"
            />
            <span className="font-medium wrap-anywhere">{what}</span>
            <span className="block text-xs text-muted-foreground">{formatDateTime(ctx, when)}</span>
          </li>
        ))}
    </ol>
  );
}

function ContractsTab({
  ctx,
  employee,
  documents,
  today,
}: {
  ctx: TenantContext;
  employee: EmployeeDetail;
  documents: StaffDocumentRow[];
  today: string;
}) {
  const { contract, contracts } = employee;
  const statements = contracts.flatMap((item, index) =>
    item.status === 'draft'
      ? []
      : item.statements.map((statement) => ({
          ...statement,
          key: `${item.id}-${statement.key}`,
          sentAt: item.sentAt,
          acceptedAt: item.acceptedAt,
          status:
            item.status === 'accepted'
              ? index === contracts.findIndex((other) => other.status === 'accepted')
                ? 'Acknowledged'
                : 'Superseded'
              : item.status === 'sent'
                ? 'Pending'
                : CONTRACT_STATUS[item.status],
        })),
  );

  return (
    <div className="flex flex-col gap-8">
      {contract && (
        <Panel
          title={contract.status === 'accepted' ? 'Current contract' : 'Latest contract'}
          action={<Badge variant="outline">{CONTRACT_STATUS[contract.status]}</Badge>}
        >
          <p className="text-sm text-muted-foreground">
            {contract.positionTitle}, {EMPLOYMENT_TYPE_LABELS[contract.employmentType]}, from{' '}
            {formatCalendarDate(contract.startDate)}.
            {contract.status === 'sent' &&
              ` ${contract.viewedAt ? 'Opened' : 'Not opened yet'}. The link expires ${formatDateTime(ctx, contract.tokenExpiresAt)}.`}
          </p>
          {contract.status === 'draft' && (
            <>
              <Warnings
                title="Check before sending"
                items={checkOffer(ctx.tenant.country, contract).warnings}
              />
              <p className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">
                This wording is a starting template, not legal advice, and has not been reviewed by
                a lawyer for your business. Have it checked before you rely on it.
              </p>
              <div className="rounded-xl border bg-muted/30 p-5">
                <p className="mb-4 text-xs font-semibold text-muted-foreground">Preview</p>
                <ContractBody body={contract.body} />
              </div>
            </>
          )}
          <ContractActions
            contractId={contract.id}
            status={contract.status}
            email={employee.email}
          />
        </Panel>
      )}

      <Panel
        title="Contracts and signing history"
        description="Every contract offered here. Open one for its log and the exact wording."
      >
        {contracts.length === 0 ? (
          <Nothing>No contract has been created for this person.</Nothing>
        ) : (
          <ul className="flex flex-col gap-2">
            {contracts.map((item) => (
              <li key={item.id}>
                <details className="rounded-xl border">
                  <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-3 text-sm">
                    <span className="min-w-0">
                      <span className="font-medium">
                        {item.positionTitle}, {EMPLOYMENT_TYPE_LABELS[item.employmentType]}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        From {formatCalendarDate(item.startDate)}
                        {item.sentAt && `, sent ${formatDateTime(ctx, item.sentAt)}`}
                      </span>
                    </span>
                    <Badge variant="outline">{CONTRACT_STATUS[item.status]}</Badge>
                  </summary>
                  <div className="flex flex-col gap-5 border-t p-4">
                    <SigningLog ctx={ctx} contract={item} />
                    {item.body && (
                      <div className="rounded-xl border bg-muted/30 p-5">
                        <p className="mb-4 text-xs font-semibold text-muted-foreground">
                          Wording as sent
                        </p>
                        <ContractBody body={item.body} />
                      </div>
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {statements.length > 0 && (
        <Panel
          title="Information statements"
          description="Statements the law says to give, sent with a contract."
        >
          <StackedTable
            caption="Information statements"
            columns={[
              { label: 'Statement' },
              { label: 'Sent' },
              { label: 'Status' },
              { label: 'Acknowledged' },
            ]}
            rows={statements.map((statement) => ({
              key: statement.key,
              cells: [
                <a
                  key="title"
                  href={statement.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  {statement.title}{' '}
                  <ExternalLink aria-label="(opens in a new tab)" className="inline size-3.5" />
                </a>,
                statement.sentAt ? formatDateTime(ctx, statement.sentAt) : '—',
                <Badge key="status" variant="outline">
                  {statement.status}
                </Badge>,
                statement.acceptedAt ? formatDateTime(ctx, statement.acceptedAt) : '—',
              ],
            }))}
          />
        </Panel>
      )}

      <Panel
        title="Contract files"
        description="Contracts signed on paper or somewhere else, scanned or uploaded."
      >
        <DocumentList
          employeeId={employee.id}
          documents={documents}
          categories={TAB_CATEGORIES.contracts}
          today={today}
          timezone={ctx.tenant.timezone}
          emptyText="No contract files uploaded."
          addLabel="Add contract file"
        />
      </Panel>
    </div>
  );
}

export async function DocumentsSection({
  ctx,
  employee,
  displayName,
  documents,
  tab,
  today,
}: {
  ctx: TenantContext;
  employee: EmployeeDetail;
  displayName: string;
  documents: StaffDocumentRow[];
  tab: DocumentTab;
  today: string;
}) {
  const notes = tab === 'notes' ? await listStaffNotes(ctx, employee.id) : [];
  const attention = documents
    .map((row) => ({ row, state: staffDocumentState(row, today) }))
    .filter(({ state }) => ['expired', 'soon', 'to_check'].includes(state.kind));
  const count = (key: DocumentTab) =>
    key === 'notes'
      ? 0
      : attention.filter(({ row }) =>
          (TAB_CATEGORIES[key] as readonly string[]).includes(row.category),
        ).length;
  const expired = attention.some(({ state }) => state.kind === 'expired');
  const base = `/staff/${employee.id}?section=documents`;

  return (
    <div className="flex flex-col gap-6">
      {attention.length > 0 && (
        <Notice
          tone={expired ? 'error' : 'warning'}
          title={
            attention.length === 1
              ? 'One document needs attention'
              : `${attention.length} documents need attention`
          }
        >
          <ul className="space-y-1">
            {attention.map(({ row, state }) => (
              <li key={row.id}>
                {row.title}:{' '}
                {state.kind === 'to_check'
                  ? `sent in by ${displayName}, waiting to be checked`
                  : `${state.kind === 'expired' ? 'expired' : 'expires'} on ${formatCalendarDate(row.expiresOn)}`}
              </li>
            ))}
          </ul>
        </Notice>
      )}

      <nav aria-label="Documents and contracts">
        <ul className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 sm:flex sm:w-max">
          {DOCUMENT_TABS.map((key) => (
            <li key={key}>
              <Link
                href={`${base}&tab=${key}`}
                scroll={false}
                aria-current={tab === key ? 'page' : undefined}
                className={cn(
                  'flex min-h-9 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  tab === key ? 'bg-card font-medium shadow-xs' : 'text-foreground/80',
                )}
              >
                {TAB_LABELS[key]}
                {count(key) > 0 && (
                  <span className="flex min-w-5 items-center justify-center rounded-full bg-warning px-1 text-xs font-semibold text-warning-text ring-1 ring-warning-border">
                    {count(key)}
                    <span className="sr-only"> need attention</span>
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {tab === 'contracts' && (
        <ContractsTab ctx={ctx} employee={employee} documents={documents} today={today} />
      )}
      {tab === 'files' && (
        <Panel title="Documents" description="Identity, right to work, résumé and references.">
          <DocumentList
            key="files"
            employeeId={employee.id}
            documents={documents}
            categories={TAB_CATEGORIES.files}
            today={today}
            timezone={ctx.tenant.timezone}
            emptyText="No documents yet. Add a passport, driver’s licence, right to work or résumé."
          />
        </Panel>
      )}
      {tab === 'qualifications' && (
        <Panel title="Qualifications" description="Certificates, licences, checks and degrees.">
          <DocumentList
            key="qualifications"
            employeeId={employee.id}
            documents={documents}
            categories={TAB_CATEGORIES.qualifications}
            today={today}
            timezone={ctx.tenant.timezone}
            emptyText="No qualifications yet. Add a first aid certificate, licence or degree."
            addLabel="Add qualification"
          />
        </Panel>
      )}
      {tab === 'notes' && (
        <Panel title="Notes">
          <StaffNotes employeeId={employee.id} notes={notes} timezone={ctx.tenant.timezone} />
        </Panel>
      )}
    </div>
  );
}
