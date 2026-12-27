import { ExternalLink } from 'lucide-react';
import Link from 'next/link';

import { FormSteps } from '@/components/forms/form-steps';
import { StackedTable } from '@/components/data/stacked-table';
import { Badge } from '@/components/ui/badge';
import { Notice } from '@/components/ui/notice';
import { formatCalendarDate, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { checkOffer, EMPLOYMENT_TYPE_LABELS } from '@/modules/hiring/compliance';
import { ContractActions } from '@/modules/hiring/components/contract-actions';
import { ContractDocument } from '@/modules/hiring/components/contract-document';
import { DOCUMENT_TABS, type DocumentTab } from '@/modules/hiring/staff-schemas';
import type { EmployeeDetail } from '@/modules/hiring/types';
import { staffDocumentState, TAB_CATEGORIES } from '@/modules/staff-files/catalog';
import { DocumentList } from '@/modules/staff-files/components/document-list';
import { StaffNotes } from '@/modules/staff-files/components/staff-notes';
import { listStaffNotes, type StaffDocumentRow } from '@/modules/staff-files/queries';
import type { TenantContext } from '@/server/context';

import { letterheadOf, PrintLink, signaturesOf } from './contract-page';
import { Nothing, Panel, Warnings } from './parts';
import { CONTRACT_STATUS, SigningLog } from './signing-log';

const TAB_LABELS: Record<DocumentTab, string> = {
  contracts: 'Contracts',
  files: 'Documents',
  qualifications: 'Qualifications',
  notes: 'Notes',
};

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
  const statements = contracts.flatMap((item) =>
    item.status === 'draft'
      ? []
      : item.statements.map((statement) => ({
          ...statement,
          key: `${item.id}-${statement.key}`,
          sentAt: item.sentAt,
          acceptedAt: item.acceptedAt,
          status:
            item.status === 'accepted'
              ? item.id === contract?.id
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
          {(contract.status === 'draft' || contract.status === 'sent') && (
            <FormSteps
              steps={['Fill in their details', 'Review the contract', 'Send it to accept']}
              current={contract.status === 'draft' ? 2 : 4}
              className="max-w-xl"
            />
          )}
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
                items={
                  checkOffer(ctx.tenant.country, {
                    ...contract,
                    minimumIncludesCasualLoading:
                      contract.employmentType === 'casual' && contract.rateSource === 'fair_work',
                  }).warnings
                }
              />
              <p className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">
                The wording follows current workplace law and the details you give, but it is not
                legal advice. Have a lawyer check it once for each kind of contract you use.
              </p>
            </>
          )}
          <ContractActions
            contractId={contract.id}
            status={contract.status}
            email={employee.email}
            draft={
              contract.draft
                ? {
                    data: contract.draft,
                    details: contract.details,
                    letterhead: letterheadOf(ctx),
                  }
                : undefined
            }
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
                        {item.supersedesId && 'Change to pay conditions: '}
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
                      <>
                        <PrintLink employeeId={employee.id} contractId={item.id} />
                        <ContractDocument
                          letterhead={letterheadOf(ctx)}
                          body={item.body}
                          signatures={signaturesOf(
                            ctx,
                            item,
                            `${employee.firstName} ${employee.lastName}`,
                          )}
                        />
                      </>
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
