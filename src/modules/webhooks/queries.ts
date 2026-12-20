import 'server-only';

import { and, desc, eq, isNull } from 'drizzle-orm';

import {
  users,
  webhookDeliveries,
  webhookEndpoints,
  webhookKeys,
  webhookReceipts,
} from '@/db/schema';
import { requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';

import { posSettingsSchema } from './schemas';

export type WebhookKeyRow = {
  id: string;
  name: string;
  kind: string;
  keyPrefix: string;
  settings: {
    bankAccountId?: string | null;
    incomeAccountId?: string | null;
    taxCodeId?: string | null;
  };
  actsAs: string | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};

export type WebhookEndpointRow = {
  id: string;
  name: string;
  url: string;
  events: string[];
  isActive: boolean;
  pausedReason: string | null;
  lastSuccessAt: Date | null;
  lastFailureAt: Date | null;
  actsAs: string | null;
  createdAt: Date;
};

export type WebhookDeliveryRow = {
  id: string;
  endpointId: string;
  eventType: string;
  status: string;
  attempts: number;
  responseStatus: number | null;
  error: string | null;
  occurredAt: Date;
  sentAt: Date | null;
  nextAttemptAt: Date;
};

export type WebhookReceiptRow = {
  id: string;
  keyId: string;
  outcome: string;
  message: string | null;
  subjectType: string | null;
  subjectId: string | null;
  receivedAt: Date;
};

export async function listWebhookKeys(ctx: TenantContext): Promise<WebhookKeyRow[]> {
  requirePermission(ctx, 'webhooks.manage');
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({
        id: webhookKeys.id,
        name: webhookKeys.name,
        kind: webhookKeys.kind,
        keyPrefix: webhookKeys.keyPrefix,
        settings: webhookKeys.settings,
        actsAs: users.fullName,
        lastUsedAt: webhookKeys.lastUsedAt,
        revokedAt: webhookKeys.revokedAt,
        createdAt: webhookKeys.createdAt,
      })
      .from(webhookKeys)
      .leftJoin(users, eq(users.id, webhookKeys.createdBy))
      .where(eq(webhookKeys.tenantId, ctx.tenantId))
      .orderBy(desc(webhookKeys.createdAt))
      .limit(100),
  );
  return rows.map((row) => ({ ...row, settings: posSettingsSchema.parse(row.settings) }));
}

export async function listWebhookEndpoints(ctx: TenantContext): Promise<WebhookEndpointRow[]> {
  requirePermission(ctx, 'webhooks.manage');
  return withRls(ctx, (tx) =>
    tx
      .select({
        id: webhookEndpoints.id,
        name: webhookEndpoints.name,
        url: webhookEndpoints.url,
        events: webhookEndpoints.events,
        isActive: webhookEndpoints.isActive,
        pausedReason: webhookEndpoints.pausedReason,
        lastSuccessAt: webhookEndpoints.lastSuccessAt,
        lastFailureAt: webhookEndpoints.lastFailureAt,
        actsAs: users.fullName,
        createdAt: webhookEndpoints.createdAt,
      })
      .from(webhookEndpoints)
      .leftJoin(users, eq(users.id, webhookEndpoints.createdBy))
      .where(and(eq(webhookEndpoints.tenantId, ctx.tenantId), isNull(webhookEndpoints.deletedAt)))
      .orderBy(desc(webhookEndpoints.createdAt))
      .limit(50),
  );
}

export async function listRecentDeliveries(
  ctx: TenantContext,
  limit = 50,
): Promise<WebhookDeliveryRow[]> {
  requirePermission(ctx, 'webhooks.manage');
  return withRls(ctx, (tx) =>
    tx
      .select({
        id: webhookDeliveries.id,
        endpointId: webhookDeliveries.endpointId,
        eventType: webhookDeliveries.eventType,
        status: webhookDeliveries.status,
        attempts: webhookDeliveries.attempts,
        responseStatus: webhookDeliveries.responseStatus,
        error: webhookDeliveries.error,
        occurredAt: webhookDeliveries.occurredAt,
        sentAt: webhookDeliveries.sentAt,
        nextAttemptAt: webhookDeliveries.nextAttemptAt,
      })
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.tenantId, ctx.tenantId))
      .orderBy(desc(webhookDeliveries.occurredAt))
      .limit(limit),
  );
}

export async function listRecentReceipts(
  ctx: TenantContext,
  limit = 50,
): Promise<WebhookReceiptRow[]> {
  requirePermission(ctx, 'webhooks.manage');
  return withRls(ctx, (tx) =>
    tx
      .select({
        id: webhookReceipts.id,
        keyId: webhookReceipts.keyId,
        outcome: webhookReceipts.outcome,
        message: webhookReceipts.message,
        subjectType: webhookReceipts.subjectType,
        subjectId: webhookReceipts.subjectId,
        receivedAt: webhookReceipts.receivedAt,
      })
      .from(webhookReceipts)
      .where(eq(webhookReceipts.tenantId, ctx.tenantId))
      .orderBy(desc(webhookReceipts.receivedAt))
      .limit(limit),
  );
}
