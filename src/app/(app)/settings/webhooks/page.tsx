import { ArrowLeft } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDateTime } from '@/lib/format';
import { getSalesPostingChoices } from '@/modules/sales/queries';
import {
  DeliveryList,
  ReceiptList,
  WebhookEndpoints,
  WebhookKeys,
} from '@/modules/webhooks/components/webhooks-manager';
import { WEBHOOK_EVENTS, WEBHOOK_KEY_KINDS } from '@/modules/webhooks/events';
import {
  listRecentDeliveries,
  listRecentReceipts,
  listWebhookEndpoints,
  listWebhookKeys,
} from '@/modules/webhooks/queries';
import {
  hasFeature,
  hasPermission,
  requirePermission,
  requireTenantContext,
} from '@/server/context';

export const metadata: Metadata = { title: 'Webhooks' };

/** Settings → Webhooks (ADR-117): keys other systems send with, and addresses we send to. */
export default async function WebhooksPage() {
  const ctx = await requireTenantContext();
  requirePermission(ctx, 'webhooks.manage');
  const [keys, endpoints, deliveries, receipts, posting] = await Promise.all([
    listWebhookKeys(ctx),
    listWebhookEndpoints(ctx),
    listRecentDeliveries(ctx),
    listRecentReceipts(ctx),
    getSalesPostingChoices(ctx),
  ]);
  const kinds = WEBHOOK_KEY_KINDS.filter((kind) => hasFeature(ctx, kind.feature)).map((kind) => ({
    key: kind.key,
    label: kind.label,
  }));
  const events = WEBHOOK_EVENTS.filter((event) => hasFeature(ctx, event.feature)).map((event) => ({
    key: event.key,
    label: event.label,
  }));
  const endpointName = new Map(endpoints.map((endpoint) => [endpoint.id, endpoint.name]));
  const keyName = new Map(keys.map((key) => [key.id, key.name]));
  const when = (date: Date | null) => (date ? formatDateTime(ctx, date) : null);

  return (
    <div className="flex w-full max-w-4xl flex-col gap-5">
      {hasPermission(ctx, 'settings.manage') && (
        <Link
          href="/settings"
          className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden className="size-4" /> Settings
        </Link>
      )}
      <PageHeader
        title="Webhooks"
        description="Connect your point of sale, accounting and other systems: they can send to Meroidea, and Meroidea can tell them when things happen."
      />
      <Card>
        <CardHeader>
          <CardTitle>Receive</CardTitle>
          <CardDescription>
            A key lets one of your systems send daily sales totals or invoice payments here. Each
            key acts as the person who made it or last saved it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <WebhookKeys
            kinds={kinds}
            posting={posting}
            keys={keys.map((key) => ({
              id: key.id,
              name: key.name,
              kind: key.kind,
              keyPrefix: key.keyPrefix,
              settings: key.settings,
              actsAs: key.actsAs,
              lastUsed: when(key.lastUsedAt),
              revoked: key.revokedAt !== null,
            }))}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Send</CardTitle>
          <CardDescription>
            When a chosen event happens we post signed JSON to your address, and try again for up to
            a day if it fails.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <WebhookEndpoints
            events={events}
            endpoints={endpoints.map((endpoint) => ({
              id: endpoint.id,
              name: endpoint.name,
              url: endpoint.url,
              events: endpoint.events,
              isActive: endpoint.isActive,
              pausedReason: endpoint.pausedReason,
              lastSuccess: when(endpoint.lastSuccessAt),
              lastFailure: when(endpoint.lastFailureAt),
              actsAs: endpoint.actsAs,
            }))}
          />
        </CardContent>
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Recently sent</CardTitle>
          </CardHeader>
          <CardContent>
            <DeliveryList
              deliveries={deliveries.map((delivery) => ({
                id: delivery.id,
                endpointName: endpointName.get(delivery.endpointId) ?? 'A removed endpoint',
                eventType: delivery.eventType,
                status: delivery.status,
                attempts: delivery.attempts,
                error: delivery.error,
                at: formatDateTime(ctx, delivery.occurredAt),
              }))}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Recently received</CardTitle>
          </CardHeader>
          <CardContent>
            <ReceiptList
              receipts={receipts.map((receipt) => ({
                id: receipt.id,
                keyName: keyName.get(receipt.keyId) ?? 'A key',
                outcome: receipt.outcome,
                message: receipt.message,
                at: formatDateTime(ctx, receipt.receivedAt),
              }))}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
