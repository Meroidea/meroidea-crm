import type { DocumentExtension } from './formats';

export type DocumentRow = {
  id: string;
  name: string;
  extension: DocumentExtension;
  sizeBytes: number;
  folder: string | null;
  version: number;
  updatedAt: Date;
  updatedByName: string | null;
};

export type DocumentVersionRow = {
  version: number;
  sizeBytes: number;
  createdAt: Date;
  createdByName: string | null;
};

export type DocumentDetail = DocumentRow & { versions: DocumentVersionRow[] };

/** A document in the Bin, or one whose files were removed for good (ADR-110). */
export type BinRow = {
  id: string;
  name: string;
  extension: DocumentExtension;
  sizeBytes: number;
  folder: string | null;
  deletedAt: Date;
  /** Null for documents deleted before the Bin recorded who did it. */
  deletedByName: string | null;
  /** Set once its files are gone. */
  purgedAt: Date | null;
};
