import 'server-only';

import { randomBytes, randomUUID } from 'node:crypto';

import { and, eq, isNull, sql } from 'drizzle-orm';

import { webhookEndpoints, webhookKeys } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { audit } from '@/server/audit';
import { hasFeature, hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { encryptField, hashLinkToken } from '@/server/crypto';
import { withRls } from '@/server/db/with-rls';
import { isAcceptableHostName } from '@/server/public-net';

import { WEBHOOK_EVENTS, type WebhookKeyKind } from './events';

import type {
  CreateWebhookKeyInput,
  WebhookEndpointInput,
  WebhookKeySettingsInput,
} from './schemas';

/** The binding that ties an endpoint's sealed secret to its own row. */
export function endpointSecretBinding(tenantId: string, endpointId: string): string {
  return `webhook_endpoint:${tenantId}:${endpointId}`;
}

/**
 * A key acts as the person who made it (or last saved it), so it can only do what that person
 * could: record daily sales, or mark invoices paid and void.
 */
function assertCanUseKind(ctx: TenantContext, kind: WebhookKeyKind): void {
  if (kind === 'pos_sales') {
    if (!hasFeature(ctx, 'daily_sales') || !hasPermission(ctx, 'sales.record')) {
      throw new AppError(
        'FORBIDDEN',
        'You need to be able to record daily sales to make this key.',
      );
    }
    return;
  }
  if (!hasFeature(ctx, 'invoices') || !hasPermission(ctx, 'invoices.manage')) {
    throw new AppError('FORBIDDEN', 'You need to be able to manage invoices to make this key.');
  }
}

function pgCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

function mapFunctionError(error: unknown, notFound: string): never {
  const code = pgCode(error);
  if (code === 'P0002') throw new AppError('NOT_FOUND', notFound);
  if (code === '42501') throw new AppError('FORBIDDEN', 'You do not have access to webhooks.');
  throw error;
}

/** A new key, shown once. Only its sha256 is stored, with a short prefix to tell keys apart. */
export async function createWebhookKey(
  ctx: TenantContext,
  input: CreateWebhookKeyInput,
): Promise<{ id: string; key: string }> {
  requirePermission(ctx, 'webhooks.manage');
  assertCanUseKind(ctx, input.kind);
  const key = `mwk_${randomBytes(32).toString('base64url')}`;
  return withRls(ctx, async (tx) => {
    const [row] = await tx
      .insert(webhookKeys)
      .values({
        tenantId: ctx.tenantId,
        name: input.name,
        kind: input.kind,
        keyPrefix: key.slice(0, 12),
        keyHash: hashLinkToken(key),
        createdBy: ctx.userId,
      })
      .returning({ id: webhookKeys.id });
    if (!row) throw new AppError('INTERNAL', 'Could not make the key.');
    await audit(tx, ctx, {
      action: 'create',
      entityType: 'webhook_key',
      entityId: row.id,
      context: { kind: input.kind },
    });
    return { id: row.id, key };
  });
}

/** Renames a key and sets where a point of sale's days go in the books. */
export async function saveWebhookKeySettings(
  ctx: TenantContext,
  input: WebhookKeySettingsInput,
): Promise<{ id: string }> {
  requirePermission(ctx, 'webhooks.manage');
  const posting = [input.bankAccountId, input.incomeAccountId].filter(Boolean).length;
  if (posting === 1) {
    throw new AppError(
      'VALIDATION',
      'Choose both the bank account and the income account, or neither.',
      {
        bankAccountId: ['Choose both accounts, or neither'],
      },
    );
  }
  return withRls(ctx, async (tx) => {
    const [existing] = await tx
      .select({ kind: webhookKeys.kind, revokedAt: webhookKeys.revokedAt })
      .from(webhookKeys)
      .where(and(eq(webhookKeys.tenantId, ctx.tenantId), eq(webhookKeys.id, input.id)))
      .limit(1);
    if (!existing || existing.revokedAt) throw new AppError('NOT_FOUND', 'That key was not found.');
    const kind = existing.kind as WebhookKeyKind;
    // Saving makes the key act as you from now on (RLS keeps created_by equal to the saver).
    assertCanUseKind(ctx, kind);
    let settings: Record<string, string | null> = {};
    if (kind === 'pos_sales' && posting === 2) {
      if (!hasFeature(ctx, 'books') || !hasPermission(ctx, 'books.record')) {
        throw new AppError(
          'FORBIDDEN',
          'You need to be able to record in the books to post sales there.',
        );
      }
      settings = {
        bankAccountId: input.bankAccountId,
        incomeAccountId: input.incomeAccountId,
        taxCodeId: input.taxCodeId,
      };
    }
    await tx
      .update(webhookKeys)
      .set({ name: input.name, settings, createdBy: ctx.userId })
      .where(and(eq(webhookKeys.tenantId, ctx.tenantId), eq(webhookKeys.id, input.id)));
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'webhook_key',
      entityId: input.id,
      context: { posts: posting === 2 },
    });
    return { id: input.id };
  });
}

export async function revokeWebhookKey(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'webhooks.manage');
  return withRls(ctx, async (tx) => {
    const revoked = await tx
      .update(webhookKeys)
      .set({ revokedAt: new Date(), revokedBy: ctx.userId, createdBy: ctx.userId })
      .where(
        and(
          eq(webhookKeys.tenantId, ctx.tenantId),
          eq(webhookKeys.id, id),
          isNull(webhookKeys.revokedAt),
        ),
      )
      .returning({ id: webhookKeys.id });
    if (revoked.length === 0) throw new AppError('NOT_FOUND', 'That key was not found.');
    await audit(tx, ctx, { action: 'delete', entityType: 'webhook_key', entityId: id });
    return { id };
  });
}

/** https, a public host name, the standard port, no login in the address. */
export function checkEndpointUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new AppError('VALIDATION', 'That address could not be read.', {
      url: ['Check the address'],
    });
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.port !== '' && url.port !== '443') ||
    !isAcceptableHostName(url.hostname)
  ) {
    throw new AppError('VALIDATION', 'Use an https address on a public host name.', {
      url: ['Use an https address on a public host name, without a port or login'],
    });
  }
  return url.toString();
}

function assertEventsAllowed(ctx: TenantContext, events: string[]): void {
  for (const key of events) {
    const event = WEBHOOK_EVENTS.find((candidate) => candidate.key === key);
    if (!event || !hasFeature(ctx, event.feature)) {
      throw new AppError(
        'VALIDATION',
        'One of those events is not switched on for this business.',
        {
          events: ['Choose events from features this business uses'],
        },
      );
    }
  }
}

function newSigningSecret(): string {
  return `mwhsec_${randomBytes(32).toString('base64url')}`;
}

/**
 * Adds or changes an endpoint. Its payloads are read as the person who saved it last, so
 * saving makes it yours (RLS keeps created_by equal to the saver). A new endpoint's signing
 * secret is returned once.
 */
export async function saveWebhookEndpoint(
  ctx: TenantContext,
  input: WebhookEndpointInput,
): Promise<{ id: string; secret: string | null }> {
  requirePermission(ctx, 'webhooks.manage');
  const url = checkEndpointUrl(input.url);
  assertEventsAllowed(ctx, input.events);
  return withRls(ctx, async (tx) => {
    if (input.id) {
      const updated = await tx
        .update(webhookEndpoints)
        .set({ name: input.name, url, events: input.events, createdBy: ctx.userId })
        .where(
          and(
            eq(webhookEndpoints.tenantId, ctx.tenantId),
            eq(webhookEndpoints.id, input.id),
            isNull(webhookEndpoints.deletedAt),
          ),
        )
        .returning({ id: webhookEndpoints.id });
      if (updated.length === 0) throw new AppError('NOT_FOUND', 'That endpoint was not found.');
      await audit(tx, ctx, {
        action: 'update',
        entityType: 'webhook_endpoint',
        entityId: input.id,
        context: { events: input.events.length },
      });
      return { id: input.id, secret: null };
    }
    const id = randomUUID();
    const secret = newSigningSecret();
    await tx.insert(webhookEndpoints).values({
      id,
      tenantId: ctx.tenantId,
      name: input.name,
      url,
      events: input.events,
      secretCiphertext: encryptField(secret, endpointSecretBinding(ctx.tenantId, id)),
      createdBy: ctx.userId,
    });
    await audit(tx, ctx, {
      action: 'create',
      entityType: 'webhook_endpoint',
      entityId: id,
      context: { events: input.events.length },
    });
    return { id, secret };
  });
}

/** A new signing secret, shown once; the old one stops working at once. */
export async function rotateEndpointSecret(
  ctx: TenantContext,
  id: string,
): Promise<{ id: string; secret: string }> {
  requirePermission(ctx, 'webhooks.manage');
  const secret = newSigningSecret();
  return withRls(ctx, async (tx) => {
    const updated = await tx
      .update(webhookEndpoints)
      .set({
        secretCiphertext: encryptField(secret, endpointSecretBinding(ctx.tenantId, id)),
        createdBy: ctx.userId,
      })
      .where(
        and(
          eq(webhookEndpoints.tenantId, ctx.tenantId),
          eq(webhookEndpoints.id, id),
          isNull(webhookEndpoints.deletedAt),
        ),
      )
      .returning({ id: webhookEndpoints.id });
    if (updated.length === 0) throw new AppError('NOT_FOUND', 'That endpoint was not found.');
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'webhook_endpoint',
      entityId: id,
      context: { secret: 'rotated' },
    });
    return { id, secret };
  });
}

export async function setEndpointActive(
  ctx: TenantContext,
  id: string,
  active: boolean,
): Promise<{ id: string }> {
  requirePermission(ctx, 'webhooks.manage');
  return withRls(ctx, async (tx) => {
    const updated = await tx
      .update(webhookEndpoints)
      .set({ isActive: active, pausedReason: null, createdBy: ctx.userId })
      .where(
        and(
          eq(webhookEndpoints.tenantId, ctx.tenantId),
          eq(webhookEndpoints.id, id),
          isNull(webhookEndpoints.deletedAt),
        ),
      )
      .returning({ id: webhookEndpoints.id });
    if (updated.length === 0) throw new AppError('NOT_FOUND', 'That endpoint was not found.');
    await audit(tx, ctx, {
      action: 'update',
      entityType: 'webhook_endpoint',
      entityId: id,
      changes: { isActive: [!active, active] },
    });
    return { id };
  });
}

export async function deleteWebhookEndpoint(
  ctx: TenantContext,
  id: string,
): Promise<{ id: string }> {
  requirePermission(ctx, 'webhooks.manage');
  return withRls(ctx, async (tx) => {
    const updated = await tx
      .update(webhookEndpoints)
      .set({ deletedAt: new Date(), isActive: false, createdBy: ctx.userId })
      .where(
        and(
          eq(webhookEndpoints.tenantId, ctx.tenantId),
          eq(webhookEndpoints.id, id),
          isNull(webhookEndpoints.deletedAt),
        ),
      )
      .returning({ id: webhookEndpoints.id });
    if (updated.length === 0) throw new AppError('NOT_FOUND', 'That endpoint was not found.');
    await audit(tx, ctx, { action: 'delete', entityType: 'webhook_endpoint', entityId: id });
    return { id };
  });
}

/** Queues a "ping" to the endpoint; the sender delivers it like any other event. */
export async function sendTestDelivery(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'webhooks.manage');
  return withRls(ctx, async (tx) => {
    try {
      await tx.execute(sql`select app.webhook_send_test(${id}::uuid)`);
    } catch (error) {
      mapFunctionError(error, 'That endpoint was not found.');
    }
    return { id };
  });
}

/** Tries a failed or given-up delivery again from the start. */
export async function retryDelivery(ctx: TenantContext, id: string): Promise<{ id: string }> {
  requirePermission(ctx, 'webhooks.manage');
  return withRls(ctx, async (tx) => {
    try {
      await tx.execute(sql`select app.webhook_retry_delivery(${id}::uuid)`);
    } catch (error) {
      mapFunctionError(error, 'That delivery cannot be sent again.');
    }
    return { id };
  });
}
