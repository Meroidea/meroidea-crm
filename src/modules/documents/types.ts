import type { DocumentStatus } from './formats';

export type DocumentLevel = 'contact' | 'opportunity' | 'item';

export type DocumentTypeRow = {
  id: string;
  name: string;
  description: string | null;
  level: DocumentLevel;
  pipelineId: string | null;
  pipelineName: string | null;
  isRequired: boolean;
  isSensitive: boolean;
  isActive: boolean;
};

export type ChecklistFile = {
  id: string;
  fileName: string;
  sizeBytes: number;
  uploadedByName: string | null;
  /** Sent by the customer through a request link (ADR-106 §16). */
  byCustomer: boolean;
  createdAt: Date;
};

export type ChecklistRequirement = {
  id: string;
  typeName: string;
  level: DocumentLevel;
  isSensitive: boolean;
  itemId: string | null;
  itemTitle: string | null;
  status: DocumentStatus;
  expiresOn: string | null;
  dueDate: string | null;
  notes: string | null;
  rejectionReason: string | null;
  verifiedByName: string | null;
  verifiedAt: Date | null;
  files: ChecklistFile[];
  /** Stages of this opportunity's pipeline that need it verified or waived (ADR-106). */
  neededFor: string[];
};

export type Checklist = {
  requirements: ChecklistRequirement[];
  /** Files on the record that answer no checklist item. */
  looseFiles: ChecklistFile[];
  /** Active types that could still be added here, by level. */
  addableTypes: { id: string; name: string; level: DocumentLevel }[];
  /** Required types this record should have but lacks (made required after it was opened). */
  missingRequired: number;
  /** The record's items, for item-level documents. */
  items: { id: string; title: string }[];
  /** Links sent to the customer from this record, newest first (ADR-106 §16). */
  requests: ChecklistRequest[];
  /** Whether the person has an email address to send a link to. */
  customerHasEmail: boolean;
};

export type ChecklistRequest = {
  id: string;
  createdAt: Date;
  createdByName: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  /** Not withdrawn and not expired, as of the page load. */
  live: boolean;
  lastUploadAt: Date | null;
  emailed: boolean;
  /** The documents asked for, with whether each has arrived since. */
  documents: { typeName: string; arrived: boolean }[];
};

/** The tenant's words for the records a checklist belongs to. */
export type ChecklistNames = { contact: string; opportunity: string; item: string };

/** Where a checklist is shown: an opportunity (its person's documents are reached through it) or a contact. */
export type ChecklistRecord =
  { opportunityId: string; contactId?: never } | { contactId: string; opportunityId?: never };
