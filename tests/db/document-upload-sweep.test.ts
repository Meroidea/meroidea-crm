import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GET as cronDocumentUploads } from '@/app/api/cron/document-uploads/route';
import { createContactSchema } from '@/modules/contacts/schemas';
import { createContact } from '@/modules/contacts/service';
import {
  finishDocumentUpload,
  removeDocument,
  startDocumentUpload,
} from '@/modules/documents/service';
import { removeAbandonedUploads } from '@/modules/documents/upload-sweep';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { readObject, removeObjects, writeObject } from '@/server/storage';

import { contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// Checklist uploads that never finished are removed after a day (ADR-106); nothing else is.

const stamp = Date.now();
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

let tenantId: string;
let userIds: string[];
let owner: TenantContext;
let contactId: string;
const written: string[] = [];

async function put(path: string, ageHours: number) {
  await writeObject(path, PDF, 'application/pdf');
  written.push(path);
  await adminDb().execute(sql`
    update storage.objects set created_at = now() - make_interval(hours => ${ageHours})
    where bucket_id = 'documents' and name = ${path}`);
}

async function finished(fileName: string) {
  const base = {
    requirementId: null,
    contactId,
    opportunityId: null,
    viaOpportunityId: null,
    fileName,
  };
  const ticket = await startDocumentUpload(owner, { ...base, sizeBytes: PDF.length });
  await writeObject(ticket.path, PDF, 'application/pdf');
  written.push(ticket.path);
  const { id } = await finishDocumentUpload(owner, { ...base, path: ticket.path });
  await adminDb().execute(sql`
    update storage.objects set created_at = now() - interval '3 days'
    where bucket_id = 'documents' and name = ${ticket.path}`);
  return { id, path: ticket.path };
}

beforeAll(async () => {
  const a = await createWorkspace(`Sweep Co ${stamp}`, `sweep-owner-${stamp}@example.com`);
  tenantId = a.tenantId;
  userIds = [a.ownerId];
  owner = await contextFor(a.ownerId, tenantId);
  contactId = (await createContact(owner, createContactSchema.parse({ firstName: 'Ana' }))).id;
}, 60_000);

afterAll(async () => {
  await removeObjects(written);
  await destroyWorkspace(tenantId, userIds);
});

describe('removing abandoned uploads', () => {
  it('removes a day-old upload nothing points at, and keeps everything else', async () => {
    const folder = `${tenantId}/contacts/${contactId}`;
    const abandoned = `${folder}/${randomUUID()}.pdf`;
    const recent = `${folder}/${randomUUID()}.pdf`;
    const library = `${tenantId}/library/${randomUUID()}.pdf`;
    await put(abandoned, 30);
    await put(recent, 2);
    await put(library, 72);
    const kept = await finished('kept.pdf');
    // A file removed from the checklist keeps its row, so its object stays for the record.
    const removed = await finished('removed.pdf');
    await removeDocument(owner, { id: removed.id, viaOpportunityId: null });

    const result = await removeAbandonedUploads();

    expect(result.removed).toBeGreaterThanOrEqual(1);
    expect(await readObject(abandoned)).toBeNull();
    for (const path of [recent, library, kept.path, removed.path]) {
      expect(await readObject(path)).not.toBeNull();
    }
  });

  it('runs only with the scheduler’s secret', async () => {
    const response = await cronDocumentUploads(
      new Request('http://localhost/api/cron/document-uploads', {
        headers: { authorization: 'Bearer not-the-secret-not-the-secret-not-it' },
      }),
    );
    expect(response.status).toBe(401);
  });
});
