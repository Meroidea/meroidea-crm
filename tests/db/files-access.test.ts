import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppError } from '@/lib/errors';
import { formatBytes, matchesFormat, splitFileName } from '@/modules/files/formats';
import { getDocument, listDocuments, listFolders } from '@/modules/files/queries';
import { blankFile } from '@/modules/files/blank-files';
import {
  createBlankDocument,
  deleteDocument,
  finishSave,
  finishUpload,
  getDownloadUrl,
  markEditing,
  openForEditing,
  renameDocument,
  startSave,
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
/**
 * A real Office file (uploads are scanned, ADR-109) that carries `text` as its archive comment,
 * so each version can be told apart when it is read back.
 */
const office = (text: string, kind: 'docx' | 'xlsx' = 'docx') => {
  const file = blankFile(kind);
  const comment = Buffer.from(text);
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const head = Buffer.from(file.subarray(0, end + 22));
  head.writeUInt16LE(comment.length, end + 20);
  return Buffer.concat([head, comment]);
};

let alphaTenant: string;
let betaTenant: string;
let alphaUsers: string[];
let betaUsers: string[];
let owner: TenantContext;
let member: TenantContext;
let outsider: TenantContext;
let documentId: string;
const stored: string[] = [];

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

/** Uploads as a browser would: ask for a ticket, put the bytes at that path, then confirm. */
async function upload(
  ctx: TenantContext,
  fileName: string,
  bytes: Buffer,
  folder: string | null = null,
) {
  const ticket = await startUpload(ctx, { fileName, sizeBytes: bytes.length });
  await writeObject(ticket.path, bytes, DOCX);
  stored.push(ticket.path);
  return {
    ...(await finishUpload(ctx, { path: ticket.path, fileName, folder })),
    path: ticket.path,
  };
}

beforeAll(async () => {
  const alpha = await createWorkspace('Files Alpha', mail('files-alpha'));
  const memberId = await addMember(alpha.tenantId, mail('files-mem'), 'Max Member', 'member');
  const beta = await createWorkspace('Files Beta', mail('files-beta'));
  alphaTenant = alpha.tenantId;
  betaTenant = beta.tenantId;
  alphaUsers = [alpha.ownerId, memberId];
  betaUsers = [beta.ownerId];
  owner = await contextFor(alpha.ownerId, alphaTenant);
  member = await contextFor(memberId, alphaTenant);
  outsider = await contextFor(beta.ownerId, betaTenant);
  documentId = (await upload(owner, 'Staff Handbook.docx', office('version one'), 'Policies')).id;
}, 120_000);

afterAll(async () => {
  const rows = (await withRls(owner, (tx) =>
    tx.execute(
      sql`select storage_path from library_document_versions where tenant_id = ${alphaTenant}`,
    ),
  )) as unknown as { storage_path: string }[];
  for (const path of new Set([...stored, ...rows.map((row) => row.storage_path)]))
    await removeObject(path);
  if (alphaTenant) await destroyWorkspace(alphaTenant, alphaUsers);
  if (betaTenant) await destroyWorkspace(betaTenant, betaUsers);
}, 60_000);

describe('the document library', () => {
  it('stores an upload under the business’s own path as version one', async () => {
    const document = await getDocument(owner, documentId);
    expect(document).toMatchObject({
      name: 'Staff Handbook',
      extension: 'docx',
      folder: 'Policies',
      version: 1,
    });
    expect(document?.versions).toHaveLength(1);
    expect(stored[0]).toMatch(new RegExp(`^${alphaTenant}/library/[0-9a-f-]{36}\\.docx$`));
    expect(await listFolders(owner)).toEqual(['Policies']);
  });

  it('lets a member read and download, but not add, rename or delete', async () => {
    expect((await listDocuments(member, {})).items.map((row) => row.name)).toEqual([
      'Staff Handbook',
    ]);
    expect((await getDownloadUrl(member, { id: documentId })).url).toContain(
      '/storage/v1/object/sign/documents/',
    );
    await expectCode(() => startUpload(member, { fileName: 'x.docx', sizeBytes: 10 }), 'FORBIDDEN');
    await expectCode(
      () => renameDocument(member, { id: documentId, name: 'Hacked', folder: null }),
      'FORBIDDEN',
    );
    await expectCode(() => deleteDocument(member, documentId), 'FORBIDDEN');
  });

  it('is refused by the database itself when a member writes past the service', async () => {
    // Members may save versions (files.edit), so the row is theirs to update, but not to rename.
    await expect(
      withRls(member, (tx) =>
        tx.execute(sql`update library_documents set name = 'Hacked' where id = ${documentId}`),
      ),
    ).rejects.toThrow();
    expect((await getDocument(owner, documentId))?.name).toBe('Staff Handbook');
  });

  it('never shows another business’s documents, or lets it claim their upload', async () => {
    expect(await getDocument(outsider, documentId)).toBeNull();
    expect((await listDocuments(outsider, {})).items).toEqual([]);
    await expectCode(() => getDownloadUrl(outsider, { id: documentId }), 'NOT_FOUND');
    await expectCode(
      () =>
        finishUpload(outsider, {
          path: stored[0] ?? '',
          fileName: 'Staff Handbook.docx',
          folder: null,
        }),
      'VALIDATION',
    );
  });

  it('refuses file types it does not handle, and a file that is not what its name says', async () => {
    await expectCode(
      () => startUpload(owner, { fileName: 'virus.exe', sizeBytes: 10 }),
      'VALIDATION',
    );
    const ticket = await startUpload(owner, { fileName: 'fake.docx', sizeBytes: 20 });
    await writeObject(ticket.path, Buffer.from('MZ this is not a document'), DOCX);
    await expectCode(
      () => finishUpload(owner, { path: ticket.path, fileName: 'fake.docx', folder: null }),
      'VALIDATION',
    );
    // The rejected upload is removed from storage, not left behind.
    expect(await readObject(ticket.path)).toBeNull();
  });

  it('blocks a document with macros, deletes it and records why, without the file', async () => {
    const macro = office('macro test');
    // An otherwise ordinary Word file with a part renamed (same length) to a macro project.
    const withMacro = Buffer.from(
      macro.toString('latin1').replaceAll('word/document.xml', 'xx/vbaProject.bin'),
      'latin1',
    );
    const ticket = await startUpload(owner, {
      fileName: 'Invoice.docx',
      sizeBytes: withMacro.length,
    });
    await writeObject(ticket.path, withMacro, DOCX);
    const error = await finishUpload(owner, {
      path: ticket.path,
      fileName: 'Invoice.docx',
      folder: null,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).message).toMatch(/blocked for your safety/);
    expect(await readObject(ticket.path)).toBeNull();
    const rows = (await withRls(owner, (tx) =>
      tx.execute(sql`select entity_type, entity_id, context from audit_logs
                     where tenant_id = ${alphaTenant} and action = 'block_upload'`),
    )) as unknown as { entity_type: string; entity_id: string | null; context: unknown }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.entity_type).toBe('library_document');
    expect(rows[0]?.context).toMatchObject({ threat: 'macro' });
    expect(JSON.stringify(rows[0]?.context)).not.toContain('Invoice');
  });

  it('audits every download', async () => {
    const rows = (await withRls(owner, (tx) =>
      tx.execute(sql`select count(*)::int as n from audit_logs
                     where tenant_id = ${alphaTenant} and action = 'download' and entity_id = ${documentId}`),
    )) as unknown as { n: number }[];
    expect(rows[0]?.n).toBeGreaterThanOrEqual(1);
  });

  it('renames, filters by search, type and folder, and hides a deleted document', async () => {
    const second = await upload(owner, 'Budget 2031.xlsx', office('numbers', 'xlsx'));
    await renameDocument(owner, { id: second.id, name: 'Budget', folder: 'Finance' });
    expect((await listDocuments(owner, { type: 'xlsx' })).items.map((row) => row.name)).toEqual([
      'Budget',
    ]);
    expect(
      (await listDocuments(owner, { folder: 'Policies' })).items.map((row) => row.name),
    ).toEqual(['Staff Handbook']);
    expect((await listDocuments(owner, { q: 'hand' })).items.map((row) => row.name)).toEqual([
      'Staff Handbook',
    ]);
    await deleteDocument(owner, second.id);
    expect((await listDocuments(owner, {})).items.map((row) => row.name)).toEqual([
      'Staff Handbook',
    ]);
    expect(await getDocument(owner, second.id)).toBeNull();
  });
});

/** Saves from the editor as the page does: a ticket, the bytes at that path, then the check. */
async function save(
  ctx: TenantContext,
  bytes: Buffer,
  options: { fromVersion: number; session: string; force?: boolean; id?: string },
) {
  const id = options.id ?? documentId;
  const ticket = await startSave(ctx, { id, sizeBytes: bytes.length });
  await writeObject(ticket.path, bytes, DOCX);
  stored.push(ticket.path);
  return {
    path: ticket.path,
    run: () =>
      finishSave(ctx, {
        id,
        path: ticket.path,
        fromVersion: options.fromVersion,
        session: options.session,
        force: options.force,
      }),
  };
}

const text = async (version: number) => {
  const document = await getDocument(owner, documentId);
  const path = (await withRls(owner, (tx) =>
    tx.execute(sql`select storage_path from library_document_versions
                   where document_id = ${documentId} and version = ${version}`),
  )) as unknown as { storage_path: string }[];
  expect(document).not.toBeNull();
  return (await readObject(path[0]?.storage_path ?? ''))?.toString() ?? null;
};

const sessionA = crypto.randomUUID();
const sessionB = crypto.randomUUID();

describe('the browser editor', () => {
  it('opens the current version through a short link, audited as a download', async () => {
    const opened = await openForEditing(member, documentId);
    expect(opened).toMatchObject({ version: 1, fileName: 'Staff Handbook.docx' });
    expect(opened.url).toContain('/storage/v1/object/sign/documents/');
    const rows = (await withRls(owner, (tx) =>
      tx.execute(sql`select action, context from audit_logs
        where tenant_id = ${alphaTenant} and entity_id = ${documentId} and context ->> 'via' = 'editor'`),
    )) as unknown as { action: string; context: Record<string, unknown> }[];
    expect(rows).toEqual([{ action: 'download', context: { version: 1, via: 'editor' } }]);
  });

  it('saves a member’s edit as one new version per editing session', async () => {
    const first = await save(member, office('version two, draft'), {
      fromVersion: 1,
      session: sessionA,
    });
    expect(await first.run()).toEqual({ version: 2, replaced: false });
    // The editor saves again a little later: same session, so the same version, new file.
    const second = await save(member, office('version two, final'), {
      fromVersion: 2,
      session: sessionA,
    });
    expect(await second.run()).toEqual({ version: 2, replaced: true });
    expect(await readObject(first.path)).toBeNull();
    expect(await text(2)).toContain('version two, final');
    expect(await text(1)).toContain('version one');
    const document = await getDocument(owner, documentId);
    expect(document).toMatchObject({ version: 2, updatedByName: 'Max Member' });
    expect(document?.versions.map((version) => version.version)).toEqual([2, 1]);
  });

  it('refuses to overwrite a newer version, unless the person saves theirs as the newest', async () => {
    const theirs = await save(owner, office('version three, owner'), {
      fromVersion: 2,
      session: sessionB,
    });
    expect(await theirs.run()).toEqual({ version: 3, replaced: false });

    const late = await save(member, office('member, late'), { fromVersion: 2, session: sessionA });
    await expectCode(late.run, 'CONFLICT');
    // The refused file does not linger in storage.
    expect(await readObject(late.path)).toBeNull();
    expect((await getDocument(owner, documentId))?.version).toBe(3);

    const forced = await save(member, office('member, as newest'), {
      fromVersion: 2,
      session: sessionA,
      force: true,
    });
    expect(await forced.run()).toEqual({ version: 4, replaced: false });
    expect(await text(3)).toContain('version three, owner');
    expect(await text(4)).toContain('member, as newest');
  });

  it('never replaces another person’s version, or a version from another session', async () => {
    const otherSession = await save(member, office('new session'), {
      fromVersion: 4,
      session: crypto.randomUUID(),
    });
    expect(await otherSession.run()).toEqual({ version: 5, replaced: false });
    // The owner holds version 5 with the member's session id: still a version of its own.
    const ownerSave = await save(owner, office('owner after'), {
      fromVersion: 5,
      session: sessionA,
    });
    expect(await ownerSave.run()).toEqual({ version: 6, replaced: false });
  });

  it('adds a version instead of replacing a file an e-signature request has pinned', async () => {
    const pinned = await save(member, office('to be signed'), {
      fromVersion: 6,
      session: sessionA,
    });
    expect(await pinned.run()).toEqual({ version: 7, replaced: false });
    await adminDb().execute(sql`
      insert into sign_requests (tenant_id, document_id, document_version, original_storage_path, title)
      values (${alphaTenant}, ${documentId}, 7, ${pinned.path}, 'Pinned copy')`);
    const next = await save(member, office('edited after the request'), {
      fromVersion: 7,
      session: sessionA,
    });
    expect(await next.run()).toEqual({ version: 8, replaced: false });
    expect(await readObject(pinned.path)).not.toBeNull();
    expect(await text(7)).toContain('to be signed');
  });

  it('rejects a save that is not the document’s kind of file, or a path the server did not give', async () => {
    const wrong = await save(member, Buffer.from('MZ not a document'), {
      fromVersion: 8,
      session: sessionA,
    });
    await expectCode(wrong.run, 'VALIDATION');
    expect(await readObject(wrong.path)).toBeNull();
    await expectCode(
      () =>
        finishSave(member, {
          id: documentId,
          path: `${betaTenant}/library/${crypto.randomUUID()}.docx`,
          fromVersion: 8,
          session: sessionA,
        }),
      'VALIDATION',
    );
    expect((await getDocument(owner, documentId))?.version).toBe(8);
  });

  it('lets only people with edit rights save', async () => {
    const viewer = {
      ...member,
      grants: new Map([...member.grants].filter(([key]) => key !== 'files.edit')),
    };
    await expectCode(() => startSave(viewer, { id: documentId, sizeBytes: 10 }), 'FORBIDDEN');
    await expectCode(() => markEditing(viewer, { id: documentId, open: true }), 'FORBIDDEN');
    // Viewing is still allowed: the page opens the document read-only.
    expect((await openForEditing(viewer, documentId)).version).toBe(8);
  });

  it('never opens or saves another business’s document', async () => {
    await expectCode(() => openForEditing(outsider, documentId), 'NOT_FOUND');
    await expectCode(() => startSave(outsider, { id: documentId, sizeBytes: 10 }), 'NOT_FOUND');
    await expectCode(() => markEditing(outsider, { id: documentId, open: true }), 'NOT_FOUND');
    // Even with a real alpha path, the check starts from the outsider's own business.
    const ticket = await startSave(owner, { id: documentId, sizeBytes: 10 });
    stored.push(ticket.path);
    await expectCode(
      () =>
        finishSave(outsider, {
          id: documentId,
          path: ticket.path,
          fromVersion: 8,
          session: sessionA,
        }),
      'VALIDATION',
    );
  });

  it('is held to the same rules by the database when a member writes past the service', async () => {
    const before = await getDocument(owner, documentId);
    const attempts = [
      sql`update library_documents set version = 99 where id = ${documentId}`,
      sql`update library_documents set folder = 'Moved', updated_by = ${member.userId} where id = ${documentId}`,
      sql`update library_documents set storage_path = ${`${betaTenant}/library/x.docx`}, updated_by = ${member.userId} where id = ${documentId}`,
      sql`update library_documents set extension = 'pdf', updated_by = ${member.userId} where id = ${documentId}`,
      // A version the owner saved is not the member's to replace.
      sql`update library_document_versions set storage_path = ${`${alphaTenant}/library/x.docx`}
          where document_id = ${documentId} and version = 3`,
    ];
    for (const attempt of attempts) {
      await withRls(member, (tx) => tx.execute(attempt)).catch(() => undefined);
    }
    const after = await getDocument(owner, documentId);
    expect(after).toMatchObject({
      version: before?.version,
      folder: before?.folder,
      extension: 'docx',
    });
    expect(await text(3)).toContain('version three, owner');
    // Pointing the document at a file no version names fails when the transaction commits.
    await expect(
      withRls(owner, (tx) =>
        tx.execute(sql`update library_documents set storage_path = ${`${alphaTenant}/library/${crypto.randomUUID()}.docx`}
                       where id = ${documentId}`),
      ),
    ).rejects.toThrow();
  });

  it('says who else has the document open, and only each person can change their own notice', async () => {
    expect(await markEditing(member, { id: documentId, open: true })).toEqual({ others: [] });
    expect(await markEditing(owner, { id: documentId, open: true })).toEqual({
      others: ['Max Member'],
    });
    await withRls(member, (tx) =>
      tx.execute(sql`delete from library_document_editors where user_id = ${owner.userId}`),
    );
    await withRls(member, (tx) =>
      tx.execute(sql`update library_document_editors set until = now() - interval '1 hour'
                     where user_id = ${owner.userId}`),
    );
    expect(await markEditing(member, { id: documentId, open: true })).toEqual({
      others: ['Files Alpha Owner'],
    });
    expect(
      await withRls(outsider, (tx) =>
        tx.execute(sql`select 1 from library_document_editors where document_id = ${documentId}`),
      ),
    ).toHaveLength(0);
    await expect(
      withRls(outsider, (tx) =>
        tx.execute(sql`insert into library_document_editors (tenant_id, document_id, user_id, until)
                       values (${alphaTenant}, ${documentId}, ${outsider.userId}, now() + interval '1 hour')`),
      ),
    ).rejects.toThrow();
    await markEditing(member, { id: documentId, open: false });
    expect(await markEditing(owner, { id: documentId, open: true })).toEqual({ others: [] });
  });

  it('creates blank Word, Excel and PowerPoint files for those who manage the library', async () => {
    for (const kind of ['docx', 'xlsx', 'pptx'] as const) {
      expect(matchesFormat(kind, blankFile(kind))).toBe(true);
    }
    const { id } = await createBlankDocument(owner, {
      kind: 'xlsx',
      name: 'Rota',
      folder: 'Policies',
    });
    const created = await getDocument(owner, id);
    expect(created).toMatchObject({ name: 'Rota', extension: 'xlsx', version: 1 });
    const opened = await openForEditing(owner, id);
    expect(opened.fileName).toBe('Rota.xlsx');
    await expectCode(
      () => createBlankDocument(member, { kind: 'docx', name: 'Mine', folder: null }),
      'FORBIDDEN',
    );
    await deleteDocument(owner, id);
  });
});

describe('small helpers', () => {
  it('reads file names and recognises file contents', () => {
    expect(splitFileName('  Q3 Report.final.PPTX ')).toEqual({
      name: 'Q3 Report.final',
      extension: 'pptx',
    });
    expect(splitFileName('notes.txt')).toBeNull();
    expect(matchesFormat('pdf', Buffer.from('%PDF-1.7'))).toBe(true);
    expect(matchesFormat('pdf', office('x'))).toBe(false);
    expect(matchesFormat('xlsx', office('x'))).toBe(true);
    expect(formatBytes(2_621_440)).toBe('2.5 MB');
  });
});

describe('a large library', () => {
  it('comes a page at a time, every document once, unfiled ones last', async () => {
    await adminDb().execute(sql`
      insert into library_documents (tenant_id, name, extension, mime_type, size_bytes, storage_path, folder)
      select ${betaTenant}, 'Doc ' || lpad(n::text, 3, '0'), 'pdf', 'application/pdf', 10,
        ${betaTenant} || '/library/' || n || '.pdf', case when n % 2 = 0 then 'Policies' end
      from generate_series(1, 130) as n`);
    const seen: { name: string; folder: string | null }[] = [];
    let cursor: string | undefined;
    do {
      const page = await listDocuments(outsider, { cursor });
      expect(page.items.length).toBeLessThanOrEqual(100);
      seen.push(...page.items.map((row) => ({ name: row.name, folder: row.folder })));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(new Set(seen.map((row) => row.name)).size).toBe(130);
    expect(seen.slice(0, 65).every((row) => row.folder === 'Policies')).toBe(true);
    expect(seen.slice(65).every((row) => row.folder === null)).toBe(true);
    await adminDb().execute(sql`delete from library_documents where tenant_id = ${betaTenant}`);
  });
});
