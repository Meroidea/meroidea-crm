'use server';

import { authedAction } from '@/server/action';

import { quoteIdSchema, saveQuoteSchema } from './schemas';
import * as quoteService from './service';

const PATHS = ['/quotes', '/contacts', '/opportunities'];
const manage = { permission: 'quotes.manage', revalidate: PATHS } as const;

export const saveQuoteAction = authedAction({ ...manage, input: saveQuoteSchema }, (ctx, input) =>
  quoteService.saveQuote(ctx, input),
);
export const sendQuoteAction = authedAction({ ...manage, input: quoteIdSchema }, (ctx, input) =>
  quoteService.sendQuote(ctx, input.id),
);
export const markQuoteSentAction = authedAction({ ...manage, input: quoteIdSchema }, (ctx, input) =>
  quoteService.markQuoteSent(ctx, input.id),
);
export const withdrawQuoteAction = authedAction({ ...manage, input: quoteIdSchema }, (ctx, input) =>
  quoteService.withdrawQuote(ctx, input.id),
);
export const deleteQuoteAction = authedAction({ ...manage, input: quoteIdSchema }, (ctx, input) =>
  quoteService.deleteQuote(ctx, input.id),
);
export const raiseInvoiceFromQuoteAction = authedAction(
  { ...manage, revalidate: [...PATHS, '/invoices'], input: quoteIdSchema },
  (ctx, input) => quoteService.raiseInvoiceFromQuote(ctx, input.id),
);
