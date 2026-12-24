import type { employees, employmentContracts } from '@/db/schema';

import type { Statement } from './compliance';
import { emptyDetails } from './contract-fields';
import { changeWording, type PayTerms } from './pay-changes';
import { renderContract, shapeOf, type ContractData } from './templates';
import type { ContractDetail } from './types';

type ContractRow = typeof employmentContracts.$inferSelect;
type EmployeeRow = Pick<typeof employees.$inferSelect, 'firstName' | 'lastName'>;
/** The part of the workspace that is named in a contract. */
export type Employer = {
  name: string;
  legalName: string | null;
  businessNumber: string | null;
  country: string | null;
};

/** Everything the wording is written from. Sent to the browser too, for the live preview. */
export function contractData(
  contract: ContractRow,
  employee: EmployeeRow,
  employer: Employer,
): ContractData {
  return {
    employerName: employer.name,
    employerLegalName: employer.legalName,
    employerNumber: employer.businessNumber,
    country: employer.country,
    employeeName: `${employee.firstName} ${employee.lastName}`,
    employmentType: contract.employmentType,
    positionTitle: contract.positionTitle,
    startDate: contract.startDate,
    endDate: contract.endDate,
    hoursPerWeek: contract.hoursPerWeek,
    payBasis: contract.payBasis,
    payRate: contract.payRate,
    currency: contract.currency,
    awardName: contract.awardName,
    awardCode: contract.awardCode,
    classification: contract.classification,
    contractorAbn: contract.contractorAbn,
    probationMonths: contract.probationMonths,
    statements: contract.statements as Statement[],
    rateSchedule: contract.rateSchedule,
    details: contract.details,
  };
}

export const payTerms = (row: ContractRow): PayTerms => ({
  employmentType: row.employmentType,
  positionTitle: row.positionTitle,
  endDate: row.endDate,
  hoursPerWeek: row.hoursPerWeek,
  payBasis: row.payBasis,
  payRate: row.payRate,
  currency: row.currency,
  awardCode: row.awardCode,
  awardName: row.awardName,
  classification: row.classification,
});

/** A change to pay conditions, worded from the agreement it takes over from (ADR-135). */
export const payChangeData = (
  contract: ContractRow,
  before: ContractRow,
  employee: EmployeeRow,
  employer: Employer,
) => ({
  employerName: employer.name,
  employerLegalName: employer.legalName,
  employeeName: `${employee.firstName} ${employee.lastName}`,
  startDate: contract.startDate,
  before: payTerms(before),
  after: payTerms(contract),
  reason: contract.changeReason,
  statements: contract.statements as Statement[],
  details: contract.details,
});
export type PayChangeData = ReturnType<typeof payChangeData>;

/** The wording for a contract's current terms. Used for the preview and frozen at send time. */
export function contractWording(
  contract: ContractRow,
  employee: EmployeeRow,
  employer: Employer,
  /** The agreement a change takes over from; required for a change. */
  before?: ContractRow | null,
): string {
  if (contract.supersedesId) {
    return before
      ? changeWording(payChangeData(contract, before, employee, employer))
      : (contract.body ?? '');
  }
  return renderContract(contractData(contract, employee, employer));
}

export function toContractDetail(
  contract: ContractRow,
  employee: EmployeeRow,
  employer: Employer,
  before?: ContractRow | null,
): ContractDetail {
  return {
    id: contract.id,
    status: contract.status,
    employmentType: contract.employmentType,
    positionTitle: contract.positionTitle,
    startDate: contract.startDate,
    endDate: contract.endDate,
    hoursPerWeek: contract.hoursPerWeek,
    payBasis: contract.payBasis,
    payRate: contract.payRate,
    currency: contract.currency,
    awardCode: contract.awardCode,
    awardName: contract.awardName,
    classification: contract.classification,
    minimumRate: contract.minimumRate,
    rateSource: contract.rateSource,
    rateSchedule: contract.rateSchedule,
    classificationRef: contract.classificationRef,
    belowMinimumReason: contract.belowMinimumReason,
    contractorAbn: contract.contractorAbn,
    probationMonths: contract.probationMonths,
    details: contract.details ?? emptyDetails(shapeOf(contractData(contract, employee, employer))),
    draft:
      contract.status === 'draft' && !contract.supersedesId
        ? contractData(contract, employee, employer)
        : null,
    body: contract.body ?? contractWording(contract, employee, employer, before),
    statements: contract.statements as Statement[],
    sentAt: contract.sentAt,
    viewedAt: contract.viewedAt,
    acceptedAt: contract.acceptedAt,
    acceptedName: contract.acceptedName,
    declinedAt: contract.declinedAt,
    tokenExpiresAt: contract.tokenExpiresAt,
  };
}
