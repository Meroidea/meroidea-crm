'use server';

import { authedAction } from '@/server/action';

import { employeeIdSchema } from './schemas';
import {
  assignDepartmentSchema,
  createDepartmentSchema,
  departmentIdSchema,
  employeeStpSchema,
  endEmploymentSchema,
  linkLoginSchema,
  renameDepartmentSchema,
  taxFileNumberSchema,
  updateProfileSchema,
} from './staff-schemas';
import * as staffService from './staff-service';

const PATHS = ['/staff', '/hiring'];
const manage = { permission: 'employees.manage', revalidate: PATHS } as const;

export const createDepartmentAction = authedAction(
  { ...manage, input: createDepartmentSchema },
  (ctx, input) => staffService.createDepartment(ctx, input.name),
);

export const renameDepartmentAction = authedAction(
  { ...manage, input: renameDepartmentSchema },
  (ctx, input) => staffService.renameDepartment(ctx, input),
);

export const deleteDepartmentAction = authedAction(
  { ...manage, input: departmentIdSchema },
  (ctx, input) => staffService.deleteDepartment(ctx, input.id),
);

export const assignDepartmentAction = authedAction(
  { ...manage, input: assignDepartmentSchema },
  (ctx, input) => staffService.assignDepartment(ctx, input),
);

export const updateEmployeeProfileAction = authedAction(
  { ...manage, input: updateProfileSchema },
  (ctx, input) => staffService.updateEmployeeProfile(ctx, input),
);

export const endEmploymentAction = authedAction(
  { ...manage, input: endEmploymentSchema },
  (ctx, input) => staffService.endEmployment(ctx, input),
);

export const removePendingHireAction = authedAction(
  { ...manage, input: employeeIdSchema },
  (ctx, input) => staffService.removePendingHire(ctx, input.id),
);

export const linkEmployeeLoginAction = authedAction(
  { ...manage, input: linkLoginSchema },
  (ctx, input) => staffService.linkEmployeeLogin(ctx, input),
);

export const updateEmployeeStpAction = authedAction(
  { permission: 'employees.manage', input: employeeStpSchema, revalidate: ['/staff'] },
  (ctx, input) => staffService.updateEmployeeStp(ctx, input),
);

export const setTaxFileNumberAction = authedAction(
  { permission: 'employees.view_sensitive', input: taxFileNumberSchema, revalidate: ['/staff'] },
  (ctx, input) => staffService.setTaxFileNumber(ctx, input),
);
