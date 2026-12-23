'use server';

import { headers } from 'next/headers';

import { authedAction } from '@/server/action';
import {
  getAwardRates,
  getMinimumRate,
  listClassifications,
  searchAwards,
} from '@/server/fair-work';
import { clientAddress } from '@/server/request';

import {
  awardSearchSchema,
  classificationListSchema,
  contractIdSchema,
  createHireSchema,
  employeeIdSchema,
  awardRatesSchema,
  minimumRateSchema,
  payChangeSchema,
  signPayChangeSchema,
} from './schemas';
import { createPayChange, signPayChange } from './pay-change-service';
import * as hiringService from './service';

const PATHS = ['/hiring'];

export const createHireAction = authedAction(
  { permission: 'employees.manage', input: createHireSchema, revalidate: PATHS },
  (ctx, input) => hiringService.createHire(ctx, input),
);

const STAFF_PATHS = ['/hiring', '/staff'];

export const createPayChangeAction = authedAction(
  { permission: 'employees.manage', input: payChangeSchema, revalidate: STAFF_PATHS },
  (ctx, input) => createPayChange(ctx, input),
);

export const signPayChangeAction = authedAction(
  { permission: 'employees.manage', input: signPayChangeSchema, revalidate: STAFF_PATHS },
  async (ctx, input) => signPayChange(ctx, input, clientAddress(await headers())),
);

export const sendContractAction = authedAction(
  { permission: 'employees.manage', input: contractIdSchema, revalidate: PATHS },
  (ctx, input) => hiringService.sendContract(ctx, input.id),
);

export const withdrawContractAction = authedAction(
  { permission: 'employees.manage', input: contractIdSchema, revalidate: PATHS },
  (ctx, input) => hiringService.withdrawContract(ctx, input.id),
);

export const revealPayrollDetailsAction = authedAction(
  { permission: 'employees.view_sensitive', input: employeeIdSchema },
  (ctx, input) => hiringService.revealPayrollDetails(ctx, input.id),
);

// Lookups against the Fair Work pay database. Read-only, but still behind the hiring permission
// so the workspace's key is not an open proxy for anyone signed in.
export const searchAwardsAction = authedAction(
  { permission: 'employees.manage', input: awardSearchSchema },
  (_ctx, input) => searchAwards(input.name),
);

export const listClassificationsAction = authedAction(
  { permission: 'employees.manage', input: classificationListSchema },
  (_ctx, input) => listClassifications(input.awardCode),
);

export const getMinimumRateAction = authedAction(
  { permission: 'employees.manage', input: minimumRateSchema },
  (_ctx, input) => getMinimumRate(input.awardCode, input.classificationRef),
);

export const getAwardRatesAction = authedAction(
  { permission: 'employees.manage', input: awardRatesSchema },
  (_ctx, input) => getAwardRates(input.awardCode, input.classificationRef, input.employmentType),
);

export const refreshAwardRatesAction = authedAction(
  { permission: 'employees.manage', input: contractIdSchema, revalidate: ['/staff', '/roster'] },
  (ctx, input) => hiringService.refreshAwardRates(ctx, input.id),
);
