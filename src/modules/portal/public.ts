import 'server-only';

import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';

import {
  auditLogs,
  contacts,
  opportunities,
  pipelineStages,
  portalLinks,
  projects,
  projectTasks,
  quoteLines,
  quotes,
  tenantMemberships,
  tenants,
  users,
} from '@/db/schema';
import { zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import { logoVersion } from '@/lib/tenant/brand';
import { OPEN_TENANT_STATUSES } from '@/lib/tenant/status';
import { recordSystemActivity } from '@/modules/activities/service';
import {
  finishRequestUpload,
  listLiveRequestItems,
  startRequestUpload,
  type PortalRequestItem,
  type RequestMeta,
} from '@/modules/documents/public';
import { notify, sendNoticeEmails, type PendingEmail } from '@/modules/notifications/service';
import { quoteNumber, quoteState, type QuoteState, type QuoteStatus } from '@/modules/quotes/types';
import { hashLinkToken } from '@/server/crypto';
import { adminDb } from '@/server/db/admin';
import { enforceRateLimit } from '@/server/rate-limit';

import type { PortalUploadFinish, PortalUploadStart, QuoteDecisionInput } from './schemas';

/**
 * The customer's side of the client portal (ADR-116). Customers have no account, so there is no
 * session for RLS to match: this file uses the privileged connection and the link's secret is the
 * credential. Every function starts from the link's hash and reaches only the one person (and,
 * when the link names one, the one opportunity) it was made for. The only ids taken from the
 * caller are a quote's and a checklist item's, each checked against that person's own.
 *
 * It shows the customer what is theirs to see: their first name, where their opportunities and
 * projects are up to (stage names and counts, never notes, owners, amounts or task titles), the
 * quotes sent to them and what the business asked them to upload.
 */

const GONE = 'This link is no longer valid. Ask the business that sent it for a new one.';
/** Answers per link and per sender per hour: plenty for a person, too few to script. */
const LINK_DECISIONS_PER_HOUR = 20;
const SENDER_DECISIONS_PER_HOUR = 30;
/** How often a view is recorded, so a page left open does not write on every refresh. */
const VIEW_RECORD_MINUTES = 5;

type Db = ReturnType<typeof adminDb>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

type Link = {
  id: string;
  tenantId: string;
  contactId: string;
  opportunityId: string | null;
  expiresAt: Date;
  lastViewedAt: Date | null;
  firstName: string;
  businessName: string;
  slug: string;
  logoPath: string | null;
  primaryColor: string | null;
  timezone: string;
  features: string[];
};

/** The link, only while it, its business and its person are all live. */
async function findLink(db: Db | Tx, token: string): Promise<Link | null> {
  const [row] = await db
    .select({
      id: portalLinks.id,
      tenantId: portalLinks.tenantId,
      contactId: portalLinks.contactId,
      opportunityId: portalLinks.opportunityId,
      expiresAt: portalLinks.expiresAt,
      lastViewedAt: portalLinks.lastViewedAt,
      firstName: contacts.firstName,
      businessName: tenants.name,
      slug: tenants.slug,
      logoPath: tenants.logoPath,
      primaryColor: tenants.primaryColor,
      timezone: tenants.timezone,
      features: tenants.features,
    })
    .from(portalLinks)
    .innerJoin(tenants, eq(tenants.id, portalLinks.tenantId))
    .innerJoin(
      contacts,
      and(eq(contacts.tenantId, portalLinks.tenantId), eq(contacts.id, portalLinks.contactId)),
    )
    .leftJoin(
      opportunities,
      and(
        eq(opportunities.tenantId, portalLinks.tenantId),
        eq(opportunities.id, portalLinks.opportunityId),
      ),
    )
    .where(
      and(
        eq(portalLinks.tokenHash, hashLinkToken(token)),
        isNull(portalLinks.revokedAt),
        gt(portalLinks.expiresAt, sql`now()`),
        // A closed business, or one whose portal is switched off, shows nothing.
        inArray(tenants.status, [...OPEN_TENANT_STATUSES]),
        sql`'client_portal' = any(${tenants.features})`,
        sql`'contacts' = any(${tenants.features})`,
        isNull(contacts.deletedAt),
        isNull(contacts.anonymizedAt),
        or(isNull(portalLinks.opportunityId), isNull(opportunities.deletedAt)),
      ),
    )
    .limit(1);
  return row ? { ...row, features: row.features ?? [] } : null;
}

/** Quotes the link reaches: the person's, narrowed to the opportunity (and person-level ones). */
function quotesOf(link: Link) {
  return and(
    eq(quotes.tenantId, link.tenantId),
    eq(quotes.contactId, link.contactId),
    isNull(quotes.deletedAt),
    link.opportunityId
      ? or(isNull(quotes.opportunityId), eq(quotes.opportunityId, link.opportunityId))
      : undefined,
  );
}

export type PortalQuote = {
  id: string;
  number: string;
  title: string;
  status: QuoteStatus;
  state: QuoteState;
  issueDate: string;
  validUntil: string;
  subtotal: string;
  taxRate: string;
  taxTotal: string;
  total: string;
  currency: string;
  fromDetails: string | null;
  notes: string | null;
  decidedAt: Date | null;
  decisionName: string | null;
  lines: { description: string; quantity: string; unitPrice: string; lineTotal: string }[];
};

export type PortalView = {
  business: { name: string; slug: string; logoVersion: string | null; color: string | null };
  firstName: string;
  expiresAt: Date;
  timezone: string;
  opportunities: {
    id: string;
    name: string;
    stageName: string;
    status: 'open' | 'won';
    /** Position among the pipeline's open stages, 1-based; equals `steps` once won. */
    step: number;
    steps: number;
  }[];
  projects: {
    id: string;
    name: string;
    status: string;
    dueOn: string | null;
    done: number;
    total: number;
  }[];
  quotes: PortalQuote[];
  uploads: PortalRequestItem[];
};

export async function getPortalView(token: string): Promise<PortalView | null> {
  const db = adminDb();
  const link = await findLink(db, token);
  if (!link) return null;
  const on = (feature: string) => link.features.includes(feature);

  // Each part of the page follows its own sub-module (ADR-118): this code reads past RLS.
  const deals = !on('opportunities')
    ? []
    : await db
        .select({
          id: opportunities.id,
          name: opportunities.name,
          status: opportunities.status,
          pipelineId: opportunities.pipelineId,
          stageId: opportunities.stageId,
          stageName: pipelineStages.name,
        })
        .from(opportunities)
        .innerJoin(
          pipelineStages,
          and(
            eq(pipelineStages.tenantId, opportunities.tenantId),
            eq(pipelineStages.id, opportunities.stageId),
          ),
        )
        .where(
          and(
            eq(opportunities.tenantId, link.tenantId),
            eq(opportunities.contactId, link.contactId),
            isNull(opportunities.deletedAt),
            // A lost opportunity and its reasons are the business's own; the customer is not shown it.
            inArray(opportunities.status, ['open', 'won']),
            link.opportunityId ? eq(opportunities.id, link.opportunityId) : undefined,
          ),
        )
        .orderBy(desc(opportunities.createdAt))
        .limit(20);

  const pipelineIds = [...new Set(deals.map((deal) => deal.pipelineId))];
  const stages = pipelineIds.length
    ? await db
        .select({ id: pipelineStages.id, pipelineId: pipelineStages.pipelineId })
        .from(pipelineStages)
        .where(
          and(
            eq(pipelineStages.tenantId, link.tenantId),
            inArray(pipelineStages.pipelineId, pipelineIds),
            eq(pipelineStages.isActive, true),
            eq(pipelineStages.category, 'open'),
          ),
        )
        .orderBy(asc(pipelineStages.position))
    : [];
  const shownDeals = deals.map((deal) => {
    const open = stages.filter((stage) => stage.pipelineId === deal.pipelineId);
    const steps = Math.max(open.length, 1);
    const at = open.findIndex((stage) => stage.id === deal.stageId);
    return {
      id: deal.id,
      name: deal.name,
      stageName: deal.stageName,
      status: deal.status as 'open' | 'won',
      step: deal.status === 'won' ? steps : Math.max(at + 1, 1),
      steps,
    };
  });

  const dealIds = deals.map((deal) => deal.id);
  const work =
    on('projects') && dealIds.length
      ? await db
          .select({
            id: projects.id,
            name: projects.name,
            status: projects.status,
            dueOn: projects.dueOn,
            done: sql<number>`count(${projectTasks.id}) filter (where ${projectTasks.status} = 'done')::int`,
            total: sql<number>`count(${projectTasks.id})::int`,
          })
          .from(projects)
          .leftJoin(
            projectTasks,
            and(
              eq(projectTasks.tenantId, projects.tenantId),
              eq(projectTasks.projectId, projects.id),
              isNull(projectTasks.deletedAt),
            ),
          )
          .where(
            and(
              eq(projects.tenantId, link.tenantId),
              inArray(projects.opportunityId, dealIds),
              isNull(projects.deletedAt),
            ),
          )
          .groupBy(projects.id)
          .orderBy(desc(projects.createdAt))
          .limit(20)
      : [];

  const today = zonedToday(link.timezone);
  const offered = on('quotes')
    ? await db
        .select({
          id: quotes.id,
          number: quotes.number,
          title: quotes.title,
          status: quotes.status,
          issueDate: quotes.issueDate,
          validUntil: quotes.validUntil,
          subtotal: quotes.subtotal,
          taxRate: quotes.taxRate,
          taxTotal: quotes.taxTotal,
          total: quotes.total,
          currency: quotes.currency,
          fromDetails: quotes.fromDetails,
          notes: quotes.notes,
          decidedAt: quotes.decidedAt,
          decisionName: quotes.decisionName,
        })
        .from(quotes)
        .where(and(quotesOf(link), inArray(quotes.status, ['sent', 'accepted', 'declined'])))
        .orderBy(desc(quotes.number))
        .limit(20)
    : [];
  const lines = offered.length
    ? await db
        .select({
          quoteId: quoteLines.quoteId,
          description: quoteLines.description,
          quantity: quoteLines.quantity,
          unitPrice: quoteLines.unitPrice,
          lineTotal: quoteLines.lineTotal,
        })
        .from(quoteLines)
        .where(
          and(
            eq(quoteLines.tenantId, link.tenantId),
            inArray(
              quoteLines.quoteId,
              offered.map((quote) => quote.id),
            ),
          ),
        )
        .orderBy(asc(quoteLines.position))
    : [];

  const uploads = on('checklists')
    ? await listLiveRequestItems({
        tenantId: link.tenantId,
        contactId: link.contactId,
        opportunityId: link.opportunityId,
      })
    : [];

  if (
    !link.lastViewedAt ||
    Date.now() - link.lastViewedAt.getTime() > VIEW_RECORD_MINUTES * 60_000
  ) {
    await db
      .update(portalLinks)
      .set({ lastViewedAt: new Date() })
      .where(and(eq(portalLinks.tenantId, link.tenantId), eq(portalLinks.id, link.id)))
      .catch(() => undefined);
  }

  return {
    business: {
      name: link.businessName,
      slug: link.slug,
      logoVersion: logoVersion(link.logoPath),
      color: link.primaryColor,
    },
    firstName: link.firstName,
    expiresAt: link.expiresAt,
    timezone: link.timezone,
    opportunities: shownDeals,
    projects: work,
    quotes: offered.map((quote) => ({
      ...quote,
      number: quoteNumber(quote.number),
      state: quoteState(quote.status, quote.validUntil, today),
      lines: lines
        .filter((line) => line.quoteId === quote.id)
        .map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          lineTotal: line.lineTotal,
        })),
    })),
    uploads,
  };
}

/**
 * The customer accepts or declines a quote by typing their name. Only a quote that is out with
 * them and still within its dates can be answered, once; the time, name and connection are kept
 * in the audit log, and the person who looks after the quote is told.
 */
export async function decideQuote(
  input: QuoteDecisionInput,
  meta: RequestMeta,
): Promise<{ status: 'accepted' | 'declined' }> {
  if (input.website) throw new AppError('VALIDATION', 'That answer could not be accepted.');
  const db = adminDb();
  const link = await findLink(db, input.token);
  if (!link || !link.features.includes('quotes')) throw new AppError('NOT_FOUND', GONE);
  await enforceRateLimit(
    {
      bucket: `portal-decide:${link.id}`,
      subject: null,
      limit: LINK_DECISIONS_PER_HOUR,
      windowSeconds: 3600,
    },
    'Too many answers for now. Please try again in an hour.',
  );
  await enforceRateLimit(
    {
      bucket: 'portal-decide-sender',
      subject: meta.ip,
      limit: SENDER_DECISIONS_PER_HOUR,
      windowSeconds: 3600,
    },
    'Too many answers for now. Please try again in an hour.',
  );

  const status = input.decision === 'accept' ? 'accepted' : 'declined';
  let emails: PendingEmail[] = [];
  await db.transaction(async (tx) => {
    // Checked again inside the transaction: the link may have been closed a moment ago.
    const live = await findLink(tx, input.token);
    if (!live) throw new AppError('NOT_FOUND', GONE);
    const [quote] = await tx
      .select({
        id: quotes.id,
        number: quotes.number,
        status: quotes.status,
        validUntil: quotes.validUntil,
        ownerUserId: quotes.ownerUserId,
        opportunityId: quotes.opportunityId,
      })
      .from(quotes)
      .where(and(quotesOf(live), eq(quotes.id, input.quoteId)))
      .limit(1)
      .for('update');
    if (!quote || quote.status === 'draft' || quote.status === 'withdrawn') {
      throw new AppError('NOT_FOUND', 'That quote is no longer available.');
    }
    if (quote.status !== 'sent') {
      throw new AppError('CONFLICT', 'This quote has already been answered.');
    }
    if (quote.validUntil < zonedToday(live.timezone)) {
      throw new AppError(
        'CONFLICT',
        'This quote has expired. Ask the business that sent it for a new one.',
      );
    }
    await tx
      .update(quotes)
      .set({
        status,
        decidedAt: new Date(),
        decisionName: input.name,
        decisionNote: input.note,
        updatedBy: null,
      })
      .where(and(eq(quotes.tenantId, live.tenantId), eq(quotes.id, quote.id)));

    const system = { tenantId: live.tenantId, userId: null };
    const reference = quoteNumber(quote.number);
    await recordSystemActivity(tx, system, {
      type: 'quote',
      subject: `Quote ${reference} ${status} by the customer`,
      contactId: live.contactId,
      opportunityId: quote.opportunityId,
      metadata: { quoteId: quote.id, portalLinkId: live.id },
    });
    await tx.insert(auditLogs).values({
      tenantId: live.tenantId,
      actorUserId: null,
      actorType: 'customer_portal',
      action: 'update',
      entityType: 'quote',
      entityId: quote.id,
      changes: { status: ['sent', status] },
      // The typed name and any note stay on the quote, where erasing the person clears them.
      context: { portalLinkId: live.id, contactId: live.contactId },
      ip: meta.ip,
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
    });
    if (quote.ownerUserId) {
      const [owner] = await tx
        .select({ userId: tenantMemberships.userId })
        .from(tenantMemberships)
        .where(
          and(
            eq(tenantMemberships.tenantId, live.tenantId),
            eq(tenantMemberships.userId, quote.ownerUserId),
            eq(tenantMemberships.status, 'active'),
          ),
        )
        .limit(1);
      if (owner) {
        emails = await notify(tx, system, [
          {
            userId: owner.userId,
            type: 'quote_decided',
            title: `Quote ${reference} ${status} by ${live.firstName}`,
            url: `/quotes/${quote.id}`,
            email: true,
          },
        ]);
      }
    }
  });

  if (emails.length > 0) {
    await db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(
        inArray(
          users.id,
          emails.map((item) => item.userId),
        ),
      )
      .then((recipients) => sendNoticeEmails(link.businessName, emails, recipients))
      .catch(() => undefined);
  }
  return { status };
}

/** A file for one of the items the business asked for, through the portal (ADR-106 §16 rules). */
export async function startPortalUpload(
  input: PortalUploadStart,
  meta: RequestMeta,
): Promise<{ path: string; token: string }> {
  const link = await findLink(adminDb(), input.token);
  if (!link || !link.features.includes('checklists')) throw new AppError('NOT_FOUND', GONE);
  const { requestId, requirementId, fileName, sizeBytes, website } = input;
  return startRequestUpload(
    {
      requestId,
      tenantId: link.tenantId,
      contactId: link.contactId,
      opportunityId: link.opportunityId,
    },
    { requirementId, fileName, sizeBytes, website },
    meta,
  );
}

export async function finishPortalUpload(
  input: PortalUploadFinish,
  meta: RequestMeta,
): Promise<{ id: string }> {
  const link = await findLink(adminDb(), input.token);
  if (!link || !link.features.includes('checklists')) throw new AppError('NOT_FOUND', GONE);
  const { requestId, requirementId, fileName, path } = input;
  return finishRequestUpload(
    {
      requestId,
      tenantId: link.tenantId,
      contactId: link.contactId,
      opportunityId: link.opportunityId,
    },
    { requirementId, fileName, path },
    meta,
    { portalLinkId: link.id },
  );
}
