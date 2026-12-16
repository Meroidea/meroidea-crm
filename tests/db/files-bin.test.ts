import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import { blankFile } from '@/modules/files/blank-files';
import { purgeExpiredDocumentBin } from '@/modules/files/bin-sweep';
import { countBin, getDocument, listBin, listDocuments } from '@/modules/files/queries';
import {
  deleteDocument,
  finishUpload,
  getDownloadUrl,
  renameDocument,
  restoreDocument,
  startUpload,
} from '@/modules/files/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { readObject, removeObject, writeObject } from '@/server/storage';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

let alphaTenant: string;
let betaTenant: string;
let alphaUsers: string[];
let betaUsers: string[];
let owner: TenantContext;
let member: TenantContext;
let outsider: TenantContext;
const stored: string[] = [];

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

async function expectRefused(run: () => Promise<unknown>) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).not.toBeNull();
}

async function upload(ctx: TenantContext, fileName: string) {
  const bytes = blankFile('docx');
  const ticket = await startUpload(ctx, { fileName, sizeBytes: bytes.length });
  await writeObject(ticket.path, bytes, DOCX);
  stored.push(ticket.path);
  const saved = await finishUpload(ctx, { path: ticket.path, fileName, folder: null });
  return { id: saved.id, path: ticket.path };
}

/** Moves a document's Bin time into the past, as if the days had gone by. */
async function binnedDaysAgo(id: string, days: number) {
  await adminDb().execute(
    sql`update library_documents set deleted_at = now() - make_interval(days => ${days})
        where id = ${id}`,
  );
}

beforeAll(async () => {
  const alpha = await createWorkspace('Bin Alpha', mail('bin-alpha'));
  const memberId = await addMember(alpha.tenantId, mail('bin-mem'), 'Mia Member', 'member');
  const beta = await createWorkspace('Bin Beta', mail('bin-beta'));
  alphaTenant = alpha.tenantId;
  betaTenant = beta.tenantId;
  alphaUsers = [alpha.ownerId, memberId];
  betaUsers = [beta.ownerId];
  owner = await contextFor(alpha.ownerId, alphaTenant);
  member = await contextFor(memberId, alphaTenant);
  outsider = await contextFor(beta.ownerId, betaTenant);
}, 120_000);

afterAll(async () => {
  for (const path of stored) await removeObject(path);
  await adminDb().execute(sql`delete from sign_requests where tenant_id = ${alphaTenant}`);
  if (alphaTenant) await destroyWorkspace(alphaTenant, alphaUsers);
  if (betaTenant) await destroyWorkspace(betaTenant, betaUsers);
}, 60_000);

describe('the document Bin', () => {
  it('records who deleted which document and when, stamped by the database', async () => {
    const { id } = await upload(owner, 'Rota 2031.docx');
    const before = Date.now();
    await deleteDocument(owner, id);

    const { items } = await listBin(owner, { view: 'bin' });
    const entry = items.find((item) => item.id === id);
    expect(entry).toMatchObject({ name: 'Rota 2031', extension: 'docx', purgedAt: null });
    expect(entry?.deletedByName).toBe('Bin Alpha Owner');
    expect(entry?.deletedAt.getTime()).toBeGreaterThanOrEqual(before - 5_000);
    expect(await countBin(owner)).toBeGreaterThanOrEqual(1);

    const [row] = (await adminDb().execute(
      sql`select deleted_by from library_documents where id = ${id}`,
    )) as unknown as { deleted_by: string }[];
    expect(row?.deleted_by).toBe(owner.userId);
  });

  it('nobody can open, download or change a document while it is in the Bin', async () => {
    const { id } = await upload(owner, 'Supplier terms.docx');
    await deleteDocument(owner, id);
    expect(await getDocument(owner, id)).toBeNull();
    expect((await listDocuments(owner, {})).items.map((row) => row.id)).not.toContain(id);
    await expectCode(() => getDownloadUrl(owner, { id }), 'NOT_FOUND');
    await expectCode(() => renameDocument(owner, { id, name: 'Renamed', folder: '' }), 'NOT_FOUND');
    // Straight to the database: a binned document cannot be renamed, even by a manager.
    await expectRefused(() =>
      withRls(owner, (tx) =>
        tx.execute(sql`update library_documents set name = 'Renamed' where id = ${id}`),
      ),
    );
  });

  it('restores a document as it was within 30 days, and audits it', async () => {
    const { id } = await upload(owner, 'Menu.docx');
    await deleteDocument(owner, id);
    await binnedDaysAgo(id, 29);
    await restoreDocument(owner, id);

    const document = await getDocument(owner, id);
    expect(document).toMatchObject({ name: 'Menu', version: 1 });
    const audits = (await withRls(owner, (tx) =>
      tx.execute(sql`select action from audit_logs
                     where tenant_id = ${alphaTenant} and entity_id = ${id} order by created_at`),
    )) as unknown as { action: string }[];
    expect(audits.map((row) => row.action).slice(-2)).toEqual(['delete', 'restore']);
    const [row] = (await adminDb().execute(
      sql`select deleted_at, deleted_by from library_documents where id = ${id}`,
    )) as unknown as { deleted_at: Date | null; deleted_by: string | null }[];
    expect(row).toEqual({ deleted_at: null, deleted_by: null });
  });

  it('cannot restore after 30 days, not even straight to the database', async () => {
    const { id } = await upload(owner, 'Old price list.docx');
    await deleteDocument(owner, id);
    await binnedDaysAgo(id, 31);
    await expectCode(() => restoreDocument(owner, id), 'NOT_FOUND');
    await expectRefused(() =>
      withRls(owner, (tx) =>
        tx.execute(sql`update library_documents set deleted_at = null where id = ${id}`),
      ),
    );
  });

  it('a person without files.manage cannot see the Bin or restore from it', async () => {
    const { id } = await upload(owner, 'Payroll notes.docx');
    await deleteDocument(owner, id);
    await expectCode(() => listBin(member, { view: 'bin' }), 'FORBIDDEN');
    await expectCode(() => restoreDocument(member, id), 'FORBIDDEN');
    await expectCode(() => deleteDocument(member, id), 'FORBIDDEN');
    // RLS hides binned documents, their names and who deleted them, from everyone else.
    const seen = (await withRls(member, (tx) =>
      tx.execute(sql`select id from library_documents where id = ${id}`),
    )) as unknown as { id: string }[];
    expect(seen).toHaveLength(0);
    const changed = (await withRls(member, (tx) =>
      tx.execute(sql`update library_documents set deleted_at = null where id = ${id} returning id`),
    )) as unknown as { id: string }[];
    expect(changed).toHaveLength(0);
  });

  it('another business cannot see or restore a document in this Bin', async () => {
    const { id } = await upload(owner, 'Floor plan.docx');
    await deleteDocument(owner, id);
    expect((await listBin(outsider, { view: 'bin' })).items.map((row) => row.id)).not.toContain(id);
    await expectCode(() => restoreDocument(outsider, id), 'NOT_FOUND');
  });

  it('pages through the Bin without losing documents deleted at the same instant', async () => {
    // 51 documents in the other business's Bin, all with one time that has microseconds, as one
    // transaction's now() does: one more than a page.
    await adminDb().execute(sql`
      insert into library_documents
        (tenant_id, name, extension, mime_type, size_bytes, storage_path, deleted_at)
      select ${betaTenant}::uuid, 'Batch ' || n, 'docx', ${DOCX}, 10,
             ${betaTenant} || '/library/batch-' || n || '.docx',
             date_trunc('second', now() - interval '1 day') + interval '0.123456 second'
        from generate_series(1, 51) as n`);
    const first = await listBin(outsider, { view: 'bin' });
    expect(first.items).toHaveLength(50);
    expect(first.nextCursor).not.toBeNull();
    const second = await listBin(outsider, { view: 'bin', cursor: first.nextCursor! });
    expect(second.nextCursor).toBeNull();
    const ids = [...first.items, ...second.items].map((row) => row.id);
    expect(ids).toHaveLength(51);
    expect(new Set(ids).size).toBe(51);
  });

  it('only the database records who deleted a document or when its files were removed', async () => {
    const { id } = await upload(owner, 'Lease.docx');
    await expectRefused(() =>
      withRls(owner, (tx) =>
        tx.execute(
          sql`update library_documents set deleted_by = ${member.userId} where id = ${id}`,
        ),
      ),
    );
    await expectRefused(() =>
      withRls(owner, (tx) =>
        tx.execute(sql`update library_documents set purged_at = now() where id = ${id}`),
      ),
    );
    await expectRefused(() =>
      withRls(owner, (tx) =>
        tx.execute(sql`select app.library_bin_purge(${alphaTenant}::uuid, ${id}::uuid)`),
      ),
    );
    // Moving to the Bin with a made-up time is stamped with the real one instead.
    await withRls(owner, (tx) =>
      tx.execute(
        sql`update library_documents set deleted_at = now() - interval '40 days' where id = ${id}`,
      ),
    );
    const [row] = (await adminDb().execute(
      sql`select deleted_at > now() - interval '1 minute' as fresh, deleted_by from library_documents where id = ${id}`,
    )) as unknown as { fresh: boolean; deleted_by: string }[];
    expect(row).toEqual({ fresh: true, deleted_by: owner.userId });
  });

  it('removes files for good after 30 days, keeps the record, and keeps a file a signature request pinned', async () => {
    const expired = await upload(owner, 'Expired.docx');
    const pinned = await upload(owner, 'Signed contract.docx');
    const recent = await upload(owner, 'Recent.docx');
    for (const document of [expired, pinned, recent]) await deleteDocument(owner, document.id);
    await binnedDaysAgo(expired.id, 31);
    await binnedDaysAgo(pinned.id, 31);
    await binnedDaysAgo(recent.id, 10);
    // A signature request is its own record and keeps the original it pinned (ADR-094).
    await adminDb().execute(
      sql`insert into sign_requests (tenant_id, document_id, document_version, original_storage_path, title)
          values (${alphaTenant}, ${pinned.id}, 1, ${pinned.path}, 'Contract')`,
    );

    await purgeExpiredDocumentBin();

    expect(await readObject(expired.path)).toBeNull();
    expect(await readObject(pinned.path)).not.toBeNull();
    expect(await readObject(recent.path)).not.toBeNull();

    const removed = await listBin(owner, { view: 'removed' });
    expect(removed.items.map((item) => item.name)).toEqual(
      expect.arrayContaining(['Expired', 'Signed contract']),
    );
    const entry = removed.items.find((item) => item.id === expired.id);
    expect(entry?.deletedByName).toBe('Bin Alpha Owner');
    expect(entry?.purgedAt).toBeInstanceOf(Date);
    expect((await listBin(owner, { view: 'bin' })).items.map((item) => item.id)).toContain(
      recent.id,
    );

    const audits = (await withRls(owner, (tx) =>
      tx.execute(sql`select actor_type, context from audit_logs
                     where tenant_id = ${alphaTenant} and entity_id = ${expired.id}
                       and action = 'delete' order by created_at`),
    )) as unknown as { actor_type: string; context: Record<string, unknown> }[];
    expect(audits.at(-1)).toMatchObject({
      actor_type: 'system',
      context: { permanent: true, bin: 'expired' },
    });

    // Removed for good is final: it cannot be restored, and a second sweep changes nothing.
    await expectCode(() => restoreDocument(owner, expired.id), 'NOT_FOUND');
    await expectRefused(() =>
      withRls(owner, (tx) =>
        tx.execute(sql`update library_documents set deleted_at = null where id = ${expired.id}`),
      ),
    );
    const again = await purgeExpiredDocumentBin();
    expect(again.removed).toBe(0);
  });
});
