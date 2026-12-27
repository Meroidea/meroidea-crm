import type { AwardRateReason } from './award-in-force';
import type { AwardRateSchedule } from './award-rates';
import type { EmploymentType, Statement } from './compliance';
import type { ContractDetails } from './contract-fields';
import type { PayChangeData } from './contract-view';
import type { PayTerms } from './pay-changes';
import type { ContractData } from './templates';

export type ContractStatus = 'draft' | 'sent' | 'accepted' | 'declined' | 'withdrawn';

export type ContractDetail = {
  id: string;
  status: ContractStatus;
  employmentType: EmploymentType;
  positionTitle: string;
  startDate: string;
  endDate: string | null;
  hoursPerWeek: string | null;
  payBasis: 'hourly' | 'annual';
  payRate: string;
  currency: string;
  awardCode: string | null;
  awardName: string | null;
  classification: string | null;
  minimumRate: string | null;
  rateSource: 'fair_work' | 'manual' | 'none';
  /** The award's published rates as last read from the pay database. */
  rateSchedule: AwardRateSchedule | null;
  /** Whether the award's rates can be read again: needs a classification from the database. */
  classificationRef: string | null;
  belowMinimumReason: string | null;
  contractorAbn: string | null;
  probationMonths: number | null;
  details: ContractDetails;
  /** What a hire's draft is worded from, for the live preview; null once it is sent. */
  draft: ContractData | null;
  /** The frozen wording once sent; a preview rendered from current terms while a draft. */
  body: string;
  statements: Statement[];
  sentAt: Date | null;
  viewedAt: Date | null;
  acceptedAt: Date | null;
  acceptedName: string | null;
  declinedAt: Date | null;
  tokenExpiresAt: Date | null;
};

export type PayrollSummary = {
  /** False when only a TFN is on file: the person has not sent their own details yet. */
  received: boolean;
  submittedAt: Date;
  hasTaxFileNumber: boolean;
  bankAccountName: string | null;
  bankAccountLast3: string | null;
  superFundName: string | null;
};

/** The award rates and pay in force today (ADR-140). */
export type RatesNow = {
  /** What they are paid today: the agreed rate, or the award's minimum where that is higher. */
  payRate: string;
  raised: boolean;
  awardCode: string | null;
  awardName: string | null;
  classification: string | null;
  classificationRef: string | null;
  schedule: AwardRateSchedule | null;
  /** Newest first. */
  history: { effectiveFrom: string; reason: AwardRateReason; minimumHourly: string | null }[];
};

export type EmployeeDetail = {
  /** Null while there is no contract. */
  ratesNow: RatesNow | null;
  id: string;
  /** The Employee ID: assigned at hire, never changed. */
  employeeNumber: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  /** They accepted a contract, so their name, email and phone can't change (ADR-134). */
  detailsFixed: boolean;
  preferredName: string | null;
  dateOfBirth: string | null;
  address: string | null;
  emergencyContactName: string | null;
  emergencyContactRelationship: string | null;
  emergencyContactPhone: string | null;
  departmentId: string | null;
  departmentName: string | null;
  /** The workspace login this person signs in with, when linked. */
  userId: string | null;
  endedOn: string | null;
  endReason: string | null;
  status: 'pending' | 'active' | 'ended';
  /** How STP reports them when that was set by hand; null follows the contract. */
  employmentBasis: string | null;
  /** The contract in force today, in full; the newest while none is accepted. */
  contract: ContractDetail | null;
  /** Every contract this person has been offered, newest first. */
  contracts: ContractSummary[];
  /** Null when not yet submitted, or when the viewer may not see payroll details at all. */
  payroll: PayrollSummary | null;
};

export type RevealedPayroll = {
  taxFileNumber: string | null;
  bankBsb: string | null;
  bankAccount: string | null;
  superMemberNumber: string | null;
};

/** What the person holding the one-time link sees. Nothing here identifies other people. */
/** The business's own heading on a contract. */
export type Letterhead = {
  name: string;
  legalName: string | null;
  businessNumber: string | null;
  color: string | null;
};

export type PublicOffer = {
  /** Set when it is a change to their pay conditions, already signed by the business. */
  change: { startDate: string; signedByName: string | null; signedAt: Date | null } | null;
  status: 'sent' | 'accepted' | 'declined';
  employerName: string;
  letterhead: Letterhead;
  employeeName: string;
  /** The employer's timezone, for showing when the offer was accepted. */
  timezone: string;
  firstName: string;
  employmentType: EmploymentType;
  positionTitle: string;
  body: string;
  statements: Statement[];
  sentAt: Date | null;
  acceptedAt: Date | null;
  acceptedName: string | null;
  /** Tax, bank and super details are still wanted from this person. */
  payrollWanted: boolean;
  payrollReceived: boolean;
  /** False when this system has no encryption key, so the details cannot be taken yet. */
  payrollAvailable: boolean;
  /** The address their login uses, once accepting has given them one (ADR-048). */
  loginEmail: string | null;
};

export type ContractSummary = {
  id: string;
  status: ContractStatus;
  employmentType: EmploymentType;
  positionTitle: string;
  startDate: string;
  createdAt: Date;
  /** The signing record, in the order it happens. */
  sentAt: Date | null;
  sentByName: string | null;
  viewedAt: Date | null;
  acceptedAt: Date | null;
  acceptedName: string | null;
  acceptedIp: string | null;
  declinedAt: Date | null;
  /** The wording as sent; null while a draft. */
  body: string | null;
  statements: Statement[];
  /** Set when this is a change to pay conditions (ADR-135). */
  supersedesId: string | null;
  changeReason: string | null;
  createdByName: string | null;
  employerSignedAt: Date | null;
  employerSignedName: string | null;
  employerSignedIp: string | null;
  tokenExpiresAt: Date | null;
  terms: PayTerms;
  details: ContractDetails | null;
  /** What a drafted change is worded from, for the live preview. */
  changeData: PayChangeData | null;
  classificationRef: string | null;
  minimumRate: string | null;
  belowMinimumReason: string | null;
  contractorAbn: string | null;
};

export type StaffRow = {
  id: string;
  /** The Employee ID: assigned at hire, never changed. */
  employeeNumber: number;
  /** Preferred name when there is one, otherwise first and last. */
  displayName: string;
  email: string;
  status: 'pending' | 'active' | 'ended';
  departmentId: string | null;
  positionTitle: string | null;
  employmentType: EmploymentType | null;
  contractStatus: ContractStatus | null;
  startDate: string | null;
};

export type DepartmentRow = { id: string; name: string; headcount: number };
