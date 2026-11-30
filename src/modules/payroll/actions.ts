'use server';

import { authedAction } from '@/server/action';

import { updatePayItems } from './items';
import { adjustLeave, saveLeaveSettings } from './leave-service';
import {
  authoriseRosterSchema,
  rosterIdSchema,
  setTaxWithheldSchema,
  stpExportSchema,
  markSuperReceivedSchema,
  postSuperPaymentSchema,
  recordSuperPaymentSchema,
  voidSuperPaymentSchema,
  payrollTaxPersonSchema,
  payrollTaxRegistrationSchema,
  payrollTaxSettingsSchema,
  recordPayrollTaxReturnSchema,
  removePayrollTaxRegistrationSchema,
  voidPayrollTaxReturnSchema,
  recordWorkersCompSchema,
  workersCompPolicySchema,
  adjustLeaveSchema,
  leaveSettingsSchema,
  updatePayItemsSchema,
} from './schemas';
import * as payrollService from './service';
import * as superService from './super-service';
import * as payrollTax from './payroll-tax-service';
import * as workersComp from './workers-comp-service';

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

const SUPER_PATHS = ['/payroll/super', '/books'];
const superAction = { permission: 'payroll.manage', revalidate: SUPER_PATHS } as const;

export const recordSuperPaymentAction = authedAction(
  { ...superAction, input: recordSuperPaymentSchema },
  (ctx, input) => superService.recordSuperPayment(ctx, input),
);
export const markSuperReceivedAction = authedAction(
  { ...superAction, input: markSuperReceivedSchema },
  (ctx, input) => superService.markSuperReceived(ctx, input),
);
export const voidSuperPaymentAction = authedAction(
  { ...superAction, input: voidSuperPaymentSchema },
  (ctx, input) => superService.voidSuperPayment(ctx, input),
);
export const postSuperPaymentAction = authedAction(
  { ...superAction, input: postSuperPaymentSchema },
  (ctx, input) => superService.postSuperPayment(ctx, input),
);

const TAX_PATHS = ['/payroll/payroll-tax'];
const TAX = { permission: 'payroll.manage', revalidate: TAX_PATHS } as const;

export const savePayrollTaxSettingsAction = authedAction(
  { ...TAX, input: payrollTaxSettingsSchema },
  (ctx, input) => payrollTax.savePayrollTaxSettings(ctx, input),
);
export const savePayrollTaxRegistrationAction = authedAction(
  { ...TAX, input: payrollTaxRegistrationSchema },
  (ctx, input) => payrollTax.savePayrollTaxRegistration(ctx, input),
);
export const removePayrollTaxRegistrationAction = authedAction(
  { ...TAX, input: removePayrollTaxRegistrationSchema },
  (ctx, input) => payrollTax.removePayrollTaxRegistration(ctx, input),
);
export const setPayrollTaxPersonAction = authedAction(
  { ...TAX, input: payrollTaxPersonSchema },
  (ctx, input) => payrollTax.setPayrollTaxPerson(ctx, input),
);
export const recordPayrollTaxReturnAction = authedAction(
  { ...TAX, input: recordPayrollTaxReturnSchema },
  (ctx, input) => payrollTax.recordPayrollTaxReturn(ctx, input),
);
export const voidPayrollTaxReturnAction = authedAction(
  { ...TAX, input: voidPayrollTaxReturnSchema },
  (ctx, input) => payrollTax.voidPayrollTaxReturn(ctx, input),
);

const WC_PATHS = ['/payroll/workers-comp'];
const WC = { permission: 'payroll.manage', revalidate: WC_PATHS } as const;

export const saveWorkersCompPolicyAction = authedAction(
  { ...WC, input: workersCompPolicySchema },
  (ctx, input) => workersComp.saveWorkersCompPolicy(ctx, input),
);
export const removeWorkersCompPolicyAction = authedAction(
  { ...WC, input: removePayrollTaxRegistrationSchema },
  (ctx, input) => workersComp.removeWorkersCompPolicy(ctx, input),
);
export const recordWorkersCompAction = authedAction(
  { ...WC, input: recordWorkersCompSchema },
  (ctx, input) => workersComp.recordWorkersCompDeclaration(ctx, input),
);
export const voidWorkersCompAction = authedAction(
  { ...WC, input: voidPayrollTaxReturnSchema },
  (ctx, input) => workersComp.voidWorkersCompDeclaration(ctx, input),
);
