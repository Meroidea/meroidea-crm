'use server';

import { headers } from 'next/headers';

import { authedAction } from '@/server/action';
import { confirmAwardLevel, refreshAwardRates } from '@/modules/hiring/award-level-service';
import { getAwardRates, listClassifications, searchAwards } from '@/server/fair-work';
import { clientAddress } from '@/server/request';

import {
  awardLevelSchema,
  awardSearchSchema,
  classificationListSchema,
  contractDetailsSchema,
  contractIdSchema,
  createHireSchema,
  employeeIdSchema,
  awardRatesSchema,
  payChangeSchema,
  signPayChangeSchema,
} from './schemas';
import { createPayChange, signPayChange } from './pay-change-service';
import { saveContractDetails } from './contract-details-service';
import * as hiringService from './service';

const PATHS = ['/staff'];

export const createHireAction = authedAction(
  { permission: 'employees.manage', input: createHireSchema, revalidate: PATHS },
  (ctx, input) => hiringService.createHire(ctx, input),
);

export const createPayChangeAction = authedAction(
  { permission: 'employees.manage', input: payChangeSchema, revalidate: PATHS },
  (ctx, input) => createPayChange(ctx, input),
);

export const signPayChangeAction = authedAction(
  { permission: 'employees.manage', input: signPayChangeSchema, revalidate: PATHS },
  async (ctx, input) => signPayChange(ctx, input, clientAddress(await headers())),
);

export const saveContractDetailsAction = authedAction(
  { permission: 'employees.manage', input: contractDetailsSchema, revalidate: PATHS },
  (ctx, input) => saveContractDetails(ctx, input),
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
  (_ctx, input) => listClassifications(input.awardCode, input.on),
);

export const getAwardRatesAction = authedAction(
  { permission: 'employees.manage', input: awardRatesSchema },
  (_ctx, input) =>
    getAwardRates(input.awardCode, input.classificationRef, input.employmentType, input.on),
);

export const refreshAwardRatesAction = authedAction(
  { permission: 'employees.manage', input: employeeIdSchema, revalidate: ['/staff', '/roster'] },
  (ctx, input) => refreshAwardRates(ctx, input.id),
);

export const confirmAwardLevelAction = authedAction(
  { permission: 'employees.manage', input: awardLevelSchema, revalidate: ['/staff', '/roster'] },
  (ctx, input) => confirmAwardLevel(ctx, input),
);
