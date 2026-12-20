'use server';

import { authedAction } from '@/server/action';

import {
  createWebhookKeySchema,
  webhookEndpointActiveSchema,
  webhookEndpointSchema,
  webhookIdSchema,
  webhookKeySettingsSchema,
} from './schemas';
import {
  createWebhookKey,
  deleteWebhookEndpoint,
  retryDelivery,
  revokeWebhookKey,
  rotateEndpointSecret,
  saveWebhookEndpoint,
  saveWebhookKeySettings,
  sendTestDelivery,
  setEndpointActive,
} from './service';

const PATHS = ['/settings/webhooks'];
const options = { permission: 'webhooks.manage' as const, revalidate: PATHS };

export const createWebhookKeyAction = authedAction(
  { ...options, input: createWebhookKeySchema },
  (ctx, input) => createWebhookKey(ctx, input),
);

export const saveWebhookKeySettingsAction = authedAction(
  { ...options, input: webhookKeySettingsSchema },
  (ctx, input) => saveWebhookKeySettings(ctx, input),
);

export const revokeWebhookKeyAction = authedAction(
  { ...options, input: webhookIdSchema },
  (ctx, input) => revokeWebhookKey(ctx, input.id),
);

export const saveWebhookEndpointAction = authedAction(
  { ...options, input: webhookEndpointSchema },
  (ctx, input) => saveWebhookEndpoint(ctx, input),
);

export const rotateEndpointSecretAction = authedAction(
  { ...options, input: webhookIdSchema },
  (ctx, input) => rotateEndpointSecret(ctx, input.id),
);

export const setEndpointActiveAction = authedAction(
  { ...options, input: webhookEndpointActiveSchema },
  (ctx, input) => setEndpointActive(ctx, input.id, input.active),
);

export const deleteWebhookEndpointAction = authedAction(
  { ...options, input: webhookIdSchema },
  (ctx, input) => deleteWebhookEndpoint(ctx, input.id),
);

export const sendTestDeliveryAction = authedAction(
  { ...options, input: webhookIdSchema },
  (ctx, input) => sendTestDelivery(ctx, input.id),
);

export const retryDeliveryAction = authedAction(
  { ...options, input: webhookIdSchema },
  (ctx, input) => retryDelivery(ctx, input.id),
);
