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
};

/** The tenant's words for the records a checklist belongs to. */
export type ChecklistNames = { contact: string; opportunity: string; item: string };

/** Where a checklist is shown: an opportunity (its person's documents are reached through it) or a contact. */
export type ChecklistRecord =
  { opportunityId: string; contactId?: never } | { contactId: string; opportunityId?: never };
