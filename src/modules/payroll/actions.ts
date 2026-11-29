'use server';

import { authedAction } from '@/server/action';

import { updatePayItems } from './items';
import { adjustLeave, saveLeaveSettings } from './leave-service';
import {
  authoriseRosterSchema,
  rosterIdSchema,
  setTaxWithheldSchema,
  stpExportSchema,
  adjustLeaveSchema,
  leaveSettingsSchema,
  updatePayItemsSchema,
} from './schemas';
import * as payrollService from './service';

const PATHS = ['/payroll', '/payslips', '/roster'];
const manage = { permission: 'payroll.manage', revalidate: PATHS } as const;

export const authoriseRosterAction = authedAction(
  { ...manage, input: authoriseRosterSchema },
  (ctx, input) => payrollService.authoriseRoster(ctx, input),
);
export const setTaxWithheldAction = authedAction(
  { ...manage, input: setTaxWithheldSchema },
  (ctx, input) => payrollService.setTaxWithheld(ctx, input),
);
export const releasePayslipsAction = authedAction(
  { ...manage, input: rosterIdSchema },
  (ctx, input) => payrollService.releasePayslips(ctx, input.rosterId),
);

export const updatePayItemsAction = authedAction(
  {
    permission: 'payroll.manage',
    input: updatePayItemsSchema,
    revalidate: ['/payroll', '/payslips'],
  },
  (ctx, input) => updatePayItems(ctx, input),
);

export const saveLeaveSettingsAction = authedAction(
  { permission: 'payroll.manage', input: leaveSettingsSchema, revalidate: ['/payroll'] },
  (ctx, input) => saveLeaveSettings(ctx, input),
);
export const adjustLeaveAction = authedAction(
  { permission: 'payroll.manage', input: adjustLeaveSchema, revalidate: ['/payroll'] },
  (ctx, input) => adjustLeave(ctx, input),
);
export const recordStpExportAction = authedAction(
  { permission: 'payroll.manage', input: stpExportSchema },
  (ctx, input) => payrollService.recordStpExport(ctx, input),
);
