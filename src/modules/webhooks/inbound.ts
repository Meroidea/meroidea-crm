import 'server-only';

import { and, eq, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';

import { webhookKeys, webhookReceipts } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { applyInvoiceStatusFromSystem } from '@/modules/invoices/service';
import { recordSaleFromSystem } from '@/modules/sales/service';
import { audit } from '@/server/audit';
import {
  hasFeature,
  loadTenantContext,
  closedToBackgroundWork,
  type TenantContext,
} from '@/server/context';
import { hashLinkToken } from '@/server/crypto';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { consumeRateLimit } from '@/server/rate-limit';

import { WEBHOOK_KEY_KINDS, type WebhookKeyKind } from './events';
import { inboundInvoiceStatusSchema, inboundPosSaleSchema, posSettingsSchema } from './schemas';

/** `mwk_` and 32 random bytes in base64url. */
const KEY_SHAPE = /^mwk_[A-Za-z0-9_-]{43}$/;
const CALLS_PER_HOUR = 600;

export type InboundResult =
  | {
      status: 200;
      body: {
        ok: true;
        outcome: 'applied' | 'unchanged';
        id: string;
        posted?: boolean;
        postingError?: string | null;
      };
    }
  | { status: 400 | 401 | 403 | 404 | 422 | 429; body: { ok: false; error: string } };

const UNAUTHORIZED: InboundResult = {
  status: 401,
  body: { ok: false, error: 'The key is missing, wrong or revoked.' },
};

export function kindForPath(path: string): WebhookKeyKind | null {
  return WEBHOOK_KEY_KINDS.find((kind) => kind.path === path)?.key ?? null;
}

/**
 * Something a business's other system sends us (ADR-117): a day's sales from a point of sale,
 * or an invoice an accounting system marked paid or void. It starts from the key's hash and
 * nothing else; the tenant and the person it acts as come only from the key's own row. The change
 * itself runs as that person through the module services, so their permissions, RLS, the feature
 * switches and the audit log apply exactly as when they are signed in.
 */
export async function receiveInbound(
  kind: WebhookKeyKind,
  authorization: string | null,
  body: Record<string, unknown>,
): Promise<InboundResult> {
  const key = /^Bearer (.+)$/.exec(authorization ?? '')?.[1]?.trim() ?? '';
  if (!KEY_SHAPE.test(key)) return UNAUTHORIZED;

  const db = adminDb();
  const [row] = await db
    .select({
      id: webhookKeys.id,
      tenantId: webhookKeys.tenantId,
      createdBy: webhookKeys.createdBy,
      settings: webhookKeys.settings,
    })
    .from(webhookKeys)
    .where(
      and(
        eq(webhookKeys.keyHash, hashLinkToken(key)),
        eq(webhookKeys.kind, kind),
        isNull(webhookKeys.revokedAt),
      ),
    )
    .limit(1);
  if (!row) return UNAUTHORIZED;

  if (
    !(await consumeRateLimit({
      bucket: `webhook-in:${row.id}`,
      subject: null,
      limit: CALLS_PER_HOUR,
      windowSeconds: 3600,
    }))
  ) {
    return { status: 429, body: { ok: false, error: 'Too many calls. Try again later.' } };
  }

  const ctx = await loadTenantContext(
    { sub: row.createdBy, role: 'authenticated' },
    row.tenantId,
  ).catch(() => null);
  if (
    !ctx ||
    ctx.tenantId !== row.tenantId ||
    ctx.isSupport ||
    closedToBackgroundWork(ctx) ||
    !hasFeature(ctx, 'webhooks')
  ) {
    return {
      status: 403,
      body: {
        ok: false,
        error: 'This key cannot be used right now. Ask the business to check it.',
      },
    };
  }

  await db.execute(sql`
    update webhook_keys set last_used_at = now()
    where id = ${row.id} and (last_used_at is null or last_used_at < now() - interval '1 minute')`);

  const parsed =
    kind === 'pos_sales'
      ? inboundPosSaleSchema.safeParse(body)
      : inboundInvoiceStatusSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      status: 400,
      body: {
        ok: false,
        error: issue
          ? `${issue.path.join('.') || 'body'}: ${issue.message}`
          : 'That could not be read.',
      },
    };
  }
  const data = parsed.data;
  const eventId = data.id;

  try {
    const result =
      'gross' in data
        ? await applyPosSale(ctx, row.id, row.settings, data)
        : await applyInvoiceStatus(ctx, data);
    await recordReceipt(ctx, row.id, eventId, {
      outcome: result.outcome,
      message: result.postingError ?? null,
      subjectType: result.subjectType,
      subjectId: result.id,
    });
    return {
      status: 200,
      body: {
        ok: true,
        outcome: result.outcome,
        id: result.id,
        ...(kind === 'pos_sales'
          ? { posted: result.posted, postingError: result.postingError }
          : {}),
      },
    };
  } catch (error) {
    if (!(error instanceof AppError) || error.code === 'INTERNAL') throw error;
    // Our own words only: an AppError's message never carries a driver error.
    await recordReceipt(ctx, row.id, eventId, {
      outcome: 'refused',
      message: error.message,
      subjectType: null,
      subjectId: null,
    });
    const status = error.code === 'NOT_FOUND' ? 404 : error.code === 'FORBIDDEN' ? 403 : 422;
    return { status, body: { ok: false, error: error.message } };
  }
}

type Applied = {
  id: string;
  outcome: 'applied' | 'unchanged';
  subjectType: string;
  posted?: boolean;
  postingError?: string | null;
};

async function applyPosSale(
  ctx: TenantContext,
  keyId: string,
  rawSettings: unknown,
  input: z.output<typeof inboundPosSaleSchema>,
): Promise<Applied> {
  const settings = posSettingsSchema.parse(rawSettings);
  const posting =
    settings.bankAccountId && settings.incomeAccountId
      ? {
          bankAccountId: settings.bankAccountId,
          incomeAccountId: settings.incomeAccountId,
          taxCodeId: settings.taxCodeId ?? null,
        }
      : null;
  const result = await recordSaleFromSystem(
    ctx,
    {
      businessDate: input.date,
      location: input.location ?? '',
      gross: input.gross,
      tax: input.tax ?? '0',
      cash: input.cash ?? null,
      card: input.card ?? null,
      other: input.other ?? null,
      transactions: input.transactions ?? null,
      notes: input.notes ?? null,
      externalId: input.id,
      keyId,
    },
    posting,
  );
  return {
    id: result.id,
    outcome: result.outcome,
    subjectType: 'daily_sale',
    posted: result.posted,
    postingError: result.postingError,
  };
}

async function applyInvoiceStatus(
  ctx: TenantContext,
  input: z.output<typeof inboundInvoiceStatusSchema>,
): Promise<Applied> {
  const number =
    typeof input.invoice === 'number' ? input.invoice : Number(input.invoice.replace(/^INV-/i, ''));
  const result = await applyInvoiceStatusFromSystem(ctx, {
    number,
    status: input.status,
    date: input.date ?? null,
    reference: input.reference ?? null,
  });
  return { id: result.id, outcome: result.outcome, subjectType: 'invoice' };
}

/**
 * The latest answer for each event id, and an `import` row in the business's audit log as the
 * key's person, so what arrived is on record next to what it changed.
 */
async function recordReceipt(
  ctx: TenantContext,
  keyId: string,
  eventId: string,
  receipt: {
    outcome: 'applied' | 'unchanged' | 'refused';
    message: string | null;
    subjectType: string | null;
    subjectId: string | null;
  },
): Promise<void> {
  await adminDb()
    .insert(webhookReceipts)
    .values({ tenantId: ctx.tenantId, keyId, eventId, ...receipt })
    .onConflictDoUpdate({
      target: [webhookReceipts.keyId, webhookReceipts.eventId],
      set: { ...receipt, receivedAt: new Date() },
    });
  if (receipt.outcome === 'unchanged') return;
  await withRls(ctx, (tx) =>
    audit(tx, ctx, {
      action: 'import',
      entityType: 'webhook_key',
      entityId: keyId,
      context: {
        via: 'webhook',
        outcome: receipt.outcome,
        subjectType: receipt.subjectType,
        subjectId: receipt.subjectId,
      },
    }),
  );
}
