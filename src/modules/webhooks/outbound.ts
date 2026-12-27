import 'server-only';

import { and, eq, sql } from 'drizzle-orm';

import { webhookDeliveries, webhookEndpoints } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { getContact } from '@/modules/contacts/queries';
import { getInvoice } from '@/modules/invoices/queries';
import { invoiceNumber } from '@/modules/invoices/types';
import { getOpportunity } from '@/modules/opportunities/queries';
import { getQuote } from '@/modules/quotes/queries';
import { quoteNumber } from '@/modules/quotes/types';
import { getTaskSummary } from '@/modules/tasks/queries';
import {
  hasFeature,
  loadTenantContext,
  closedToBackgroundWork,
  type TenantContext,
} from '@/server/context';
import { decryptField } from '@/server/crypto';
import { adminDb } from '@/server/db/admin';
import { postToPublicUrl, UnsafeAddressError } from '@/server/public-net';

import { PAUSE_AFTER_ABANDONED, RETRY_MINUTES } from './events';
import { endpointSecretBinding } from './service';
import { signPayload } from './signing';

type Claimed = {
  id: string;
  tenantId: string;
  endpointId: string;
  eventType: string;
  subjectType: string;
  subjectId: string;
  occurredAt: Date;
  attempts: number;
};

/** A claim older than this is taken to have died with its process and may be claimed again. */
const CLAIM_LEASE = '2 minutes';

/**
 * Sends queued webhook deliveries (ADR-117). Runs after a change is saved, while people use the
 * app and from the daily cron: there is no paid queue. Rows are claimed with `skip locked` and a
 * lease, so two runs never send the same delivery at once.
 *
 * `adminDb` is used only to claim deliveries, read the endpoint and write the outcome. The
 * payload is read as the endpoint's person through the modules' own queries, so it never shows
 * more than they could see; a record they cannot see is sent as its id alone.
 */
export async function drainWebhookDeliveries(
  options: { tenantId?: string; limit?: number; deadlineMs?: number } = {},
): Promise<{ sent: number; failed: number }> {
  const limit = options.limit ?? 20;
  const stopAt = Date.now() + (options.deadlineMs ?? 25_000);
  const claimed = await claim(options.tenantId ?? null, limit);
  let sent = 0;
  let failed = 0;
  const contexts = new Map<string, TenantContext | null>();
  for (const delivery of claimed) {
    if (Date.now() > stopAt) {
      await release(delivery.id);
      continue;
    }
    const ok = await deliver(delivery, contexts).catch(async () => {
      await recordFailure(delivery, null, 'Something went wrong sending this.');
      return false;
    });
    if (ok) sent += 1;
    else failed += 1;
  }
  return { sent, failed };
}

async function claim(tenantId: string | null, limit: number): Promise<Claimed[]> {
  const rows = (await adminDb().execute(sql`
    update webhook_deliveries d
    set claimed_at = now(), attempts = d.attempts + 1
    where d.id in (
      select id from webhook_deliveries
      where status in ('pending', 'failed')
        and next_attempt_at <= now()
        and (claimed_at is null or claimed_at < now() - ${CLAIM_LEASE}::interval)
        ${tenantId ? sql`and tenant_id = ${tenantId}` : sql``}
      order by next_attempt_at
      limit ${limit}
      for update skip locked
    )
    returning d.id, d.tenant_id as "tenantId", d.endpoint_id as "endpointId",
      d.event_type as "eventType", d.subject_type as "subjectType", d.subject_id as "subjectId",
      d.occurred_at as "occurredAt", d.attempts`)) as unknown as Claimed[];
  return rows;
}

async function release(id: string): Promise<void> {
  await adminDb()
    .update(webhookDeliveries)
    .set({ claimedAt: null, attempts: sql`greatest(${webhookDeliveries.attempts} - 1, 0)` })
    .where(eq(webhookDeliveries.id, id));
}

async function contextFor(
  tenantId: string,
  userId: string,
  cache: Map<string, TenantContext | null>,
): Promise<TenantContext | null> {
  const cacheKey = `${tenantId}:${userId}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey) ?? null;
  const ctx = await loadTenantContext({ sub: userId, role: 'authenticated' }, tenantId).catch(
    () => null,
  );
  const usable =
    ctx &&
    ctx.tenantId === tenantId &&
    !ctx.isSupport &&
    !closedToBackgroundWork(ctx) &&
    hasFeature(ctx, 'webhooks')
      ? ctx
      : null;
  cache.set(cacheKey, usable);
  return usable;
}

async function deliver(
  delivery: Claimed,
  contexts: Map<string, TenantContext | null>,
): Promise<boolean> {
  const db = adminDb();
  const [endpoint] = await db
    .select({
      url: webhookEndpoints.url,
      secretCiphertext: webhookEndpoints.secretCiphertext,
      createdBy: webhookEndpoints.createdBy,
      isActive: webhookEndpoints.isActive,
      deletedAt: webhookEndpoints.deletedAt,
    })
    .from(webhookEndpoints)
    .where(
      and(
        eq(webhookEndpoints.tenantId, delivery.tenantId),
        eq(webhookEndpoints.id, delivery.endpointId),
      ),
    )
    .limit(1);
  if (!endpoint || endpoint.deletedAt || (!endpoint.isActive && delivery.eventType !== 'ping')) {
    await abandon(delivery, 'The endpoint is paused or removed.');
    return false;
  }
  const ctx = await contextFor(delivery.tenantId, endpoint.createdBy, contexts);
  if (!ctx) {
    await abandon(
      delivery,
      'The person this endpoint acts as no longer has access. Save the endpoint again.',
    );
    return false;
  }

  const body = JSON.stringify({
    id: delivery.id,
    type: delivery.eventType,
    occurredAt: new Date(delivery.occurredAt).toISOString(),
    data: await payloadFor(ctx, delivery),
  });
  const secret = decryptField(
    endpoint.secretCiphertext,
    endpointSecretBinding(delivery.tenantId, delivery.endpointId),
  );
  const timestamp = Math.floor(Date.now() / 1000);

  let status: number | null = null;
  let problem: string | null = null;
  try {
    const response = await postToPublicUrl(endpoint.url, body, {
      'meroidea-signature': signPayload(secret, body, timestamp),
      'meroidea-event': delivery.eventType,
      'meroidea-delivery': delivery.id,
    });
    status = response.status;
    if (status < 200 || status >= 300) problem = `The endpoint answered ${status}.`;
  } catch (error) {
    problem =
      error instanceof UnsafeAddressError
        ? 'The address is not on the public internet.'
        : error instanceof Error && error.message === 'timeout'
          ? 'The endpoint did not answer within 10 seconds.'
          : 'Could not connect to the endpoint.';
  }

  if (problem === null) {
    await db
      .update(webhookDeliveries)
      .set({
        status: 'sent',
        sentAt: new Date(),
        responseStatus: status,
        error: null,
        claimedAt: null,
      })
      .where(eq(webhookDeliveries.id, delivery.id));
    await db
      .update(webhookEndpoints)
      .set({ lastSuccessAt: new Date() })
      .where(
        and(
          eq(webhookEndpoints.tenantId, delivery.tenantId),
          eq(webhookEndpoints.id, delivery.endpointId),
        ),
      );
    return true;
  }
  await recordFailure(delivery, status, problem);
  return false;
}

/** Our own words for each try: never a response body or a driver error. */
async function recordFailure(
  delivery: Claimed,
  status: number | null,
  problem: string,
): Promise<void> {
  const db = adminDb();
  const wait = RETRY_MINUTES[delivery.attempts - 1];
  if (wait === undefined) {
    await abandon(delivery, problem, status);
  } else {
    await db
      .update(webhookDeliveries)
      .set({
        status: 'failed',
        responseStatus: status,
        error: problem,
        claimedAt: null,
        nextAttemptAt: sql`now() + ${`${wait} minutes`}::interval`,
      })
      .where(eq(webhookDeliveries.id, delivery.id));
  }
  await db
    .update(webhookEndpoints)
    .set({ lastFailureAt: new Date() })
    .where(
      and(
        eq(webhookEndpoints.tenantId, delivery.tenantId),
        eq(webhookEndpoints.id, delivery.endpointId),
      ),
    );
}

async function abandon(delivery: Claimed, problem: string, status: number | null = null) {
  const db = adminDb();
  await db
    .update(webhookDeliveries)
    .set({ status: 'abandoned', responseStatus: status, error: problem, claimedAt: null })
    .where(eq(webhookDeliveries.id, delivery.id));
  // Several given up in a row: stop queueing for this endpoint until someone looks at it.
  await db.execute(sql`
    update webhook_endpoints e set is_active = false,
      paused_reason = 'Paused after ' || ${PAUSE_AFTER_ABANDONED}::int || ' deliveries in a row failed.'
    where e.tenant_id = ${delivery.tenantId} and e.id = ${delivery.endpointId} and e.is_active
      and (select count(*) from (
             select status from webhook_deliveries
             where tenant_id = e.tenant_id and endpoint_id = e.id and status in ('sent', 'abandoned')
             order by occurred_at desc limit ${PAUSE_AFTER_ABANDONED}) recent
           where recent.status = 'abandoned') >= ${PAUSE_AFTER_ABANDONED}`);
}

async function quietly<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AppError) return null;
    throw error;
  }
}

const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null);

/** What the endpoint's person may see of the record, or just its id. */
async function payloadFor(ctx: TenantContext, delivery: Claimed): Promise<Record<string, unknown>> {
  const id = delivery.subjectId;
  switch (delivery.subjectType) {
    case 'webhook_endpoint':
      return { message: 'This is a test from Meroidea.' };
    case 'contact': {
      const contact = await quietly(() => getContact(ctx, id));
      if (!contact) return { contactId: id };
      return {
        contactId: contact.id,
        firstName: contact.firstName,
        lastName: contact.lastName,
        email: contact.email,
        phone: contact.phone,
        status: contact.status,
        ownerUserId: contact.ownerUserId,
        createdAt: iso(contact.createdAt),
      };
    }
    case 'opportunity': {
      const opportunity = await quietly(() => getOpportunity(ctx, id));
      if (!opportunity) return { opportunityId: id };
      return {
        opportunityId: opportunity.id,
        name: opportunity.name,
        status: opportunity.status,
        pipelineId: opportunity.pipelineId,
        stageId: opportunity.stageId,
        stageName: opportunity.stageName,
        contactId: opportunity.contactId,
        organizationId: opportunity.organizationId,
        amount: opportunity.canViewRevenue ? opportunity.amount : null,
        currency: opportunity.canViewRevenue ? opportunity.currency : null,
        expectedCloseDate: opportunity.expectedCloseDate,
        ownerUserId: opportunity.ownerUserId,
      };
    }
    case 'invoice': {
      const invoice = await quietly(() => getInvoice(ctx, id));
      if (!invoice) return { invoiceId: id };
      return {
        invoiceId: invoice.id,
        number: invoiceNumber(invoice.number),
        status: invoice.status,
        customerName: invoice.customerName,
        issueDate: invoice.issueDate,
        dueDate: invoice.dueDate,
        total: invoice.total,
        balance: invoice.balance,
        currency: invoice.currency,
        paidAt: iso(invoice.paidAt),
      };
    }
    case 'quote': {
      const quote = await quietly(() => getQuote(ctx, id));
      if (!quote) return { quoteId: id };
      return {
        quoteId: quote.id,
        number: quoteNumber(quote.number),
        status: quote.status,
        title: quote.title,
        contactId: quote.contactId,
        opportunityId: quote.opportunityId,
        total: quote.total,
        currency: quote.currency,
        decidedAt: iso(quote.decidedAt),
      };
    }
    case 'task': {
      const task = await quietly(() => getTaskSummary(ctx, id));
      if (!task) return { taskId: id };
      return {
        taskId: task.id,
        title: task.title,
        status: task.status,
        priority: task.priority,
        dueAt: iso(task.dueAt),
        completedAt: iso(task.completedAt),
        contactId: task.contactId,
        opportunityId: task.opportunityId,
      };
    }
    default:
      return { id };
  }
}
