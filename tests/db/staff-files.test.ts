import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '@/lib/errors';
import { removeAbandonedUploads } from '@/modules/documents/upload-sweep';
import { getEmployee } from '@/modules/hiring/queries';
import {
  getPayPeriod,
  getStaffAccess,
  getStaffAttendance,
  getStaffLeave,
  listStaffPayslips,
  listStaffPositions,
} from '@/modules/hiring/profile-queries';
import { sweepTenant } from '@/modules/notifications/alerts';
import {
  getAvailability,
  listMyStaffDocuments,
  listStaffDocuments,
  listStaffFileFlags,
  listStaffNotes,
} from '@/modules/staff-files/queries';
import { emailStaffWithoutLogin } from '@/modules/staff-files/reminders';
import { saveAvailabilitySchema, saveStaffDocumentSchema } from '@/modules/staff-files/schemas';
import * as staffFiles from '@/modules/staff-files/service';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';
import { readObject, writeObject } from '@/server/storage';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

// Staff files (ADR-133): who may see and change them, renewals, and reminders before they expire.

const outbox = vi.hoisted(() => ({
  sent: [] as { to: string; subject: string; text: string }[],
  down: false,
}));
vi.mock('@/server/email', () => ({
  isEmailConfigured: () => true,
  sendEmail: async (message: { to: string; subject: string; text: string }) => {
    if (outbox.down) return { sent: false, reason: 'failed' };
    outbox.sent.push(message);
    return { sent: true };
  },
}));

const stamp = Date.now();
const mail = (name: string) => `${name}-${stamp}@example.com`;
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');

let tenantId: string;
let betaTenant: string;
let users: string[];
let betaUsers: string[];
let owner: TenantContext;
let manager: TenantContext;
/** General staff with a staff record of their own. */
let sam: TenantContext;
/** General staff with none. */
let kit: TenantContext;
let outsider: TenantContext;
let samRecord: string;
/** On the books with no login. */
let noLogin: string;

async function expectCode(run: () => Promise<unknown>, code: AppError['code']) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

async function addEmployee(tenant: string, firstName: string, userId: string | null) {
  const rows = (await adminDb().execute(sql`
    insert into employees (tenant_id, first_name, last_name, email, user_id, status)
    values (${tenant}, ${firstName}, 'Synthetic', ${mail(firstName.toLowerCase())}, ${userId}, 'active')
    returning id`)) as unknown as { id: string }[];
  return rows[0]!.id;
}

/** A calendar date this many days from today, where the business is. */
async function day(offset: number): Promise<string> {
  const rows = (await adminDb().execute(sql`
    select ((now() at time zone timezone)::date + ${offset}::int)::text as day
    from tenants where id = ${tenantId}`)) as unknown as { day: string }[];
  return rows[0]!.day;
}

type SaveInput = Partial<Parameters<typeof saveStaffDocumentSchema.parse>[0] & object>;

async function save(ctx: TenantContext, employeeId: string | null, input: SaveInput) {
  return staffFiles.saveStaffDocument(
    ctx,
    saveStaffDocumentSchema.parse({ employeeId, file: null, documentType: 'visa', ...input }),
  );
}

async function upload(ctx: TenantContext, employeeId: string | null, bytes = PDF) {
  const ticket = await staffFiles.startStaffUpload(ctx, {
    employeeId,
    fileName: 'scan.pdf',
    sizeBytes: bytes.length,
  });
  await writeObject(ticket.path, bytes, 'application/pdf');
  return { path: ticket.path, fileName: 'scan.pdf' };
}

type Notice = { user_id: string; type: string; title: string; url: string };
async function noticesFor(documentId: string): Promise<Notice[]> {
  return (await adminDb().execute(sql`
    select user_id, type, title, url from notifications
    where tenant_id = ${tenantId} and dedupe_key like ${`staff-doc:${documentId}:%`}
    order by created_at, type`)) as unknown as Notice[];
}

beforeAll(async () => {
  const alpha = await createWorkspace(`Files Alpha ${stamp}`, mail('files-owner'));
  const beta = await createWorkspace(`Files Beta ${stamp}`, mail('files-beta'));
  tenantId = alpha.tenantId;
  betaTenant = beta.tenantId;
  const [managerId, samId, kitId] = await Promise.all([
    addMember(tenantId, mail('files-manager'), 'Mo Manager', 'manager'),
    addMember(tenantId, mail('files-sam'), 'Sam Synthetic', 'member'),
    addMember(tenantId, mail('files-kit'), 'Kit Member', 'member'),
  ]);
  users = [alpha.ownerId, managerId, samId, kitId];
  betaUsers = [beta.ownerId];
  owner = await contextFor(alpha.ownerId, tenantId);
  manager = await contextFor(managerId, tenantId);
  sam = await contextFor(samId, tenantId);
  kit = await contextFor(kitId, tenantId);
  outsider = await contextFor(beta.ownerId, betaTenant);
  samRecord = await addEmployee(tenantId, 'Sam', samId);
  noLogin = await addEmployee(tenantId, 'Nola', null);
}, 120_000);

afterAll(async () => {
  if (tenantId) await destroyWorkspace(tenantId, users);
  if (betaTenant) await destroyWorkspace(betaTenant, betaUsers);
}, 60_000);

beforeEach(() => {
  outbox.sent.length = 0;
  outbox.down = false;
});

describe('who can open a staff file', () => {
  let visa: string;
  let hidden: string;
  let nolas: string;

  beforeAll(async () => {
    visa = (await save(owner, samRecord, { file: await upload(owner, samRecord) })).id;
    hidden = (await save(owner, samRecord, { documentType: 'other', title: 'Warning letter' })).id;
    nolas = (await save(owner, noLogin, { file: await upload(owner, noLogin) })).id;
    await staffFiles.addStaffNote(owner, { employeeId: samRecord, body: 'Asked for more hours.' });
  });

  it('shows an admin everything on it', async () => {
    const ids = (await listStaffDocuments(owner, samRecord)).map((row) => row.id);
    expect(ids).toEqual(expect.arrayContaining([visa, hidden]));
    expect((await listStaffNotes(owner, samRecord)).map((note) => note.body)).toEqual([
      'Asked for more hours.',
    ]);
    expect((await staffFiles.getStaffDocumentUrl(owner, visa)).url).toContain('/staff/');
  });

  it('shows a person their own documents, and never the notes or files kept from them', async () => {
    expect((await listMyStaffDocuments(sam))?.map((row) => row.id)).toEqual([visa]);
    await staffFiles.getStaffDocumentUrl(sam, visa);
    await expectCode(() => staffFiles.getStaffDocumentUrl(sam, hidden), 'NOT_FOUND');
    await expectCode(() => listStaffNotes(sam, samRecord), 'FORBIDDEN');
    // Not only refused by the code: the database returns none of it either.
    const seen = (await withRls(sam, (tx) =>
      tx.execute(sql`select
        (select count(*)::int from employee_notes) as notes,
        (select count(*)::int from employee_availability) as availability,
        (select array_agg(id) from employee_documents) as documents`),
    )) as unknown as { notes: number; availability: number; documents: string[] }[];
    expect(seen[0]).toEqual({ notes: 0, availability: 0, documents: [visa] });
  });

  it('refuses a colleague’s file, and has nothing for someone with no staff record', async () => {
    await expectCode(() => staffFiles.getStaffDocumentUrl(sam, nolas), 'NOT_FOUND');
    await expectCode(() => listStaffDocuments(sam, noLogin), 'FORBIDDEN');
    await expectCode(() => save(sam, noLogin, {}), 'FORBIDDEN');
    expect(await listMyStaffDocuments(kit)).toBeNull();
    await expectCode(() => staffFiles.getStaffDocumentUrl(kit, visa), 'NOT_FOUND');
    await expectCode(() => upload(kit, null), 'NOT_FOUND');
  });

  it('refuses another business entirely', async () => {
    await expectCode(() => staffFiles.getStaffDocumentUrl(outsider, visa), 'NOT_FOUND');
    await expectCode(() => staffFiles.removeStaffDocument(outsider, visa), 'NOT_FOUND');
    await expectCode(() => save(outsider, samRecord, {}), 'NOT_FOUND');
    await expectCode(
      () => staffFiles.addStaffNote(outsider, { employeeId: samRecord, body: 'x' }),
      'NOT_FOUND',
    );
    expect(await listStaffDocuments(outsider, samRecord)).toEqual([]);
    expect(await listStaffNotes(outsider, samRecord)).toEqual([]);
    expect((await listStaffFileFlags(outsider)).size).toBe(0);
  });

  it('closes when the staff feature is switched off', async () => {
    const features = (on: boolean) =>
      adminDb().execute(sql`
        update tenants set features = ${on ? sql`array_append(features, 'staff')` : sql`array_remove(features, 'staff')`}
        where id = ${tenantId}`);
    await features(false);
    try {
      const rows = (await withRls(owner, (tx) =>
        tx.execute(sql`select count(*)::int as n from employee_documents`),
      )) as unknown as { n: number }[];
      expect(rows[0]?.n).toBe(0);
    } finally {
      await features(true);
    }
  });

  it('records every download, without the document’s title', async () => {
    const rows = (await adminDb().execute(sql`
      select actor_user_id, context::text as context from audit_logs
      where tenant_id = ${tenantId} and entity_type = 'employee_document' and action = 'download'
        and entity_id = ${visa}`)) as unknown as { actor_user_id: string; context: string }[];
    expect(rows.map((row) => row.actor_user_id).sort()).toEqual([owner.userId, sam.userId].sort());
    const all = (await adminDb().execute(sql`
      select count(*)::int as n from audit_logs
      where tenant_id = ${tenantId} and (context::text like '%Warning letter%'
        or changes::text like '%Warning letter%' or context::text like '%more hours%')`)) as unknown as {
      n: number;
    }[];
    expect(all[0]?.n).toBe(0);
  });
});

describe('files', () => {
  it('refuses a path that is not this person’s, a disguised file and a second save', async () => {
    const theirs = await upload(owner, noLogin);
    await expectCode(() => save(owner, samRecord, { file: theirs }), 'VALIDATION');

    const fake = await upload(owner, samRecord, Buffer.from('MZ not a pdf'));
    await expectCode(() => save(owner, samRecord, { file: fake }), 'VALIDATION');
    expect(await readObject(fake.path)).toBeNull();

    const file = await upload(owner, samRecord);
    await save(owner, samRecord, { file });
    await expectCode(() => save(owner, samRecord, { file }), 'CONFLICT');
    expect(await readObject(file.path)).not.toBeNull();
  });

  it('deletes the stored file with the document, and leaves unfinished uploads to the sweep', async () => {
    const file = await upload(owner, samRecord);
    const { id } = await save(owner, samRecord, { file });
    const kept = await upload(owner, samRecord);
    await save(owner, samRecord, { file: kept });
    const abandoned = await upload(owner, samRecord);
    await staffFiles.removeStaffDocument(owner, id);
    expect(await readObject(file.path)).toBeNull();
    expect((await listStaffDocuments(owner, samRecord)).map((row) => row.id)).not.toContain(id);

    await adminDb().execute(sql`
      update storage.objects set created_at = now() - interval '3 days'
      where bucket_id = 'documents' and name in (${kept.path}, ${abandoned.path})`);
    await removeAbandonedUploads();
    expect(await readObject(abandoned.path)).toBeNull();
    expect(await readObject(kept.path)).not.toBeNull();
  });
});

describe('a person sending in their own renewal', () => {
  it('waits to be checked, keeps the old one current until then, and tells the admins', async () => {
    const old = await save(owner, samRecord, {
      documentType: 'first_aid',
      expiresOn: await day(5),
    });
    const sent = await save(sam, null, {
      documentType: 'first_aid',
      expiresOn: await day(1000),
      replacesId: old.id,
      file: await upload(sam, null),
    });
    const find = async (id: string) =>
      (await listStaffDocuments(owner, samRecord)).find((row) => row.id === id);
    expect((await find(sent.id))?.checkedAt).toBeNull();
    expect((await find(old.id))?.supersededAt).toBeNull();
    expect((await listStaffFileFlags(owner)).get(samRecord)).toMatchObject({ soon: 1, toCheck: 1 });

    const told = (await adminDb().execute(sql`
      select user_id, title from notifications
      where tenant_id = ${tenantId} and type = 'staff_document_uploaded'`)) as unknown as {
      user_id: string;
      title: string;
    }[];
    expect(told.map((row) => row.user_id)).toContain(owner.userId);
    expect(told.map((row) => row.user_id)).not.toContain(sam.userId);
    expect(outbox.sent.map((message) => message.to)).toContain(mail('files-owner'));

    // They cannot pass it themselves, by the app or by the database.
    await expectCode(() => staffFiles.checkStaffDocument(sam, sent.id), 'FORBIDDEN');
    await withRls(sam, (tx) =>
      tx.execute(sql`update employee_documents set checked_at = now() where id = ${sent.id}`),
    );
    expect((await find(sent.id))?.checkedAt).toBeNull();
    await expect(
      withRls(sam, (tx) =>
        tx.execute(sql`
          insert into employee_documents
            (tenant_id, employee_id, category, document_type, title, uploaded_by, checked_at,
             storage_path, file_name)
          values (${tenantId}, ${samRecord}, 'identity', 'passport', 'Passport', ${sam.userId}, now(),
            ${`${tenantId}/staff/${samRecord}/${randomUUID()}.pdf`}, 'a.pdf')`),
      ),
    ).rejects.toThrow();

    await staffFiles.checkStaffDocument(owner, sent.id);
    expect((await find(sent.id))?.checkedAt).not.toBeNull();
    expect((await find(old.id))?.supersededAt).not.toBeNull();

    // Taking the renewal off the file makes the old one count again.
    await staffFiles.removeStaffDocument(owner, sent.id);
    expect((await find(old.id))?.supersededAt).toBeNull();
    await staffFiles.removeStaffDocument(owner, old.id);
  });

  it('may not send contracts or files kept from them, or without a file', async () => {
    const file = await upload(sam, null);
    await expectCode(
      () => save(sam, null, { documentType: 'signed_contract', file }),
      'VALIDATION',
    );
    await expectCode(
      () => save(sam, null, { documentType: 'other', title: 'x', file }),
      'VALIDATION',
    );
    await expectCode(() => save(sam, null, {}), 'VALIDATION');
  });

  it('cannot renew somebody else’s document', async () => {
    const [nolas] = await listStaffDocuments(owner, noLogin);
    const file = await upload(sam, null);
    await expectCode(() => save(sam, null, { replacesId: nolas!.id, file }), 'NOT_FOUND');
    await expectCode(() => save(owner, samRecord, { replacesId: nolas!.id }), 'NOT_FOUND');
  });
});

describe('reminders', () => {
  it('tells the person and the admins once at each stage, and by email', async () => {
    const { id } = await save(owner, samRecord, { title: 'Work visa', expiresOn: await day(45) });
    await sweepTenant(tenantId);
    await sweepTenant(tenantId);
    const first = await noticesFor(id);
    expect(first.find((row) => row.user_id === sam.userId)).toMatchObject({
      type: 'my_document_expiring',
      url: '/settings/profile#staff-documents',
    });
    expect(first.find((row) => row.user_id === owner.userId)).toMatchObject({
      type: 'staff_document_expiring',
      url: `/staff/${samRecord}?section=documents&tab=files`,
    });
    expect(first.filter((row) => row.user_id === sam.userId)).toHaveLength(1);
    expect(first.map((row) => row.user_id)).not.toContain(kit.userId);
    const wanted = (await adminDb().execute(sql`
      select bool_and(email_wanted) as wanted from notifications
      where dedupe_key like ${`staff-doc:${id}:%`}`)) as unknown as { wanted: boolean }[];
    expect(wanted[0]?.wanted).toBe(true);

    for (const [offset, count] of [
      [30, 2],
      [7, 3],
      [-1, 4],
    ] as const) {
      // Moves today closer by moving the date, and drops the date from the key so the stage shows.
      await adminDb().execute(sql`
        update employee_documents set expires_on = ${await day(offset)} where id = ${id}`);
      await sweepTenant(tenantId);
      expect((await noticesFor(id)).filter((row) => row.user_id === sam.userId)).toHaveLength(
        count,
      );
    }
    expect((await noticesFor(id)).at(-1)?.type).toMatch(/_expired$/);
    await staffFiles.removeStaffDocument(owner, id);
  });

  it('says nothing about documents replaced, unchecked, removed, long expired or far off', async () => {
    const soon = await day(3);
    const old = await save(owner, samRecord, { expiresOn: soon });
    await save(owner, samRecord, { expiresOn: await day(900), replacesId: old.id });
    const removed = await save(owner, samRecord, { expiresOn: soon });
    await staffFiles.removeStaffDocument(owner, removed.id);
    const unchecked = await save(sam, null, { expiresOn: soon, file: await upload(sam, null) });
    const ancient = await save(owner, samRecord, { expiresOn: await day(-31) });
    const far = await save(owner, samRecord, { expiresOn: await day(61) });
    await sweepTenant(tenantId);
    for (const { id } of [old, removed, unchecked, ancient, far]) {
      expect(await noticesFor(id)).toEqual([]);
    }
  });

  it('keeps a file hidden from the person out of their reminders, and stops when they leave', async () => {
    const soon = await day(3);
    const hidden = await save(owner, samRecord, {
      documentType: 'other',
      title: 'Final warning',
      expiresOn: soon,
    });
    await sweepTenant(tenantId);
    const told = (await noticesFor(hidden.id)).map((row) => row.user_id);
    expect(told).toContain(owner.userId);
    expect(told).not.toContain(sam.userId);

    const gone = await addEmployee(tenantId, 'Gale', null);
    const theirs = await save(owner, gone, { expiresOn: soon });
    await adminDb().execute(
      sql`update employees set status = 'ended', ended_on = current_date where id = ${gone}`,
    );
    await sweepTenant(tenantId);
    expect(await noticesFor(theirs.id)).toEqual([]);
  });

  it('emails someone with no login once a stage, and tries again if it could not be sent', async () => {
    const { id } = await save(owner, noLogin, {
      title: 'Confidential visa name',
      expiresOn: await day(20),
    });
    const business = { id: tenantId, name: 'Files Alpha' };
    outbox.down = true;
    expect(await emailStaffWithoutLogin(business)).toBe(0);
    outbox.down = false;
    expect(await emailStaffWithoutLogin(business)).toBe(1);
    expect(await emailStaffWithoutLogin(business)).toBe(0);
    expect(outbox.sent).toHaveLength(1);
    expect(outbox.sent[0]).toMatchObject({ to: mail('nola') });
    expect(outbox.sent[0]?.text).toContain('visa');
    expect(outbox.sent[0]?.text).not.toContain('Confidential');
    // The admins still hear about it in the app.
    await sweepTenant(tenantId);
    expect((await noticesFor(id)).map((row) => row.user_id)).toContain(owner.userId);
  });

  it('cannot be run or read by a signed-in person', async () => {
    for (const call of [
      sql`select app.sweep_staff_document_alerts(${tenantId}::uuid)`,
      sql`select * from app.claim_staff_document_emails(${tenantId}::uuid)`,
      sql`select reminded_stage from employee_documents`,
    ]) {
      await expect(withRls(owner, (tx) => tx.execute(call))).rejects.toThrow();
    }
  });
});

describe('notes and availability', () => {
  it('keeps the wording of a note as it was written, and lets an admin remove it', async () => {
    const { id } = await staffFiles.addStaffNote(owner, { employeeId: noLogin, body: 'First' });
    await expect(
      withRls(owner, (tx) =>
        tx.execute(sql`update employee_notes set body = 'Changed' where id = ${id}`),
      ),
    ).rejects.toThrow();
    await staffFiles.removeStaffNote(owner, id);
    expect(await listStaffNotes(owner, noLogin)).toEqual([]);
    await expectCode(() => staffFiles.removeStaffNote(owner, id), 'NOT_FOUND');
  });

  it('saves the week, clears a day, and refuses staff and other businesses', async () => {
    const week = (days: object[]) => saveAvailabilitySchema.parse({ employeeId: samRecord, days });
    await staffFiles.saveAvailability(
      owner,
      week([
        { weekday: 1, kind: 'between', from: '09:00', to: '15:30' },
        { weekday: 7, kind: 'none', from: null, to: null },
      ]),
    );
    const saved = await getAvailability(owner, samRecord);
    expect(saved).toHaveLength(7);
    expect(saved[0]).toEqual({ weekday: 1, kind: 'between', from: '09:00', to: '15:30' });
    expect(saved[1]?.kind).toBe('unknown');
    const clear = week([{ weekday: 1, kind: 'unknown', from: null, to: null }]);
    await staffFiles.saveAvailability(owner, clear);
    expect((await getAvailability(owner, samRecord))[0]?.kind).toBe('unknown');
    expect((await getAvailability(owner, samRecord))[6]?.kind).toBe('none');
    await expectCode(() => staffFiles.saveAvailability(sam, clear), 'FORBIDDEN');
    await expectCode(() => staffFiles.saveAvailability(outsider, clear), 'NOT_FOUND');
  });
});

describe('the rest of the profile', () => {
  const person = () => ({ employeeId: samRecord, userId: sam.userId });

  it('gathers time, shifts, positions, leave and pay for whoever may see each', async () => {
    const [from, to, today] = [await day(-3), await day(3), await day(0)];
    await adminDb().execute(sql`
      with r as (
        insert into rosters (tenant_id, starts_on, ends_on, status, published_at)
        values (${tenantId}, ${from}, ${to}, 'published', now()) returning id
      ), t as (
        insert into roster_teams (tenant_id, name, color)
        values (${tenantId}, 'Counter', 'roster-teal') returning id
      ), m as (
        insert into roster_team_members (tenant_id, team_id, user_id)
        select ${tenantId}, id, ${sam.userId} from t
      )
      insert into roster_shifts (tenant_id, roster_id, user_id, team_id, starts_at, ends_at,
        break_minutes, published_at)
      select ${tenantId}, r.id, ${sam.userId}, t.id, now() + interval '26 hours',
        now() + interval '34 hours', 30, now() from r, t`);
    await adminDb().execute(sql`
      insert into time_entries (tenant_id, user_id, clock_in, clock_out, break_minutes, status)
      select ${tenantId}, u, now() - interval '30 hours', now() - interval '22 hours', 30, 'approved'
      from unnest(array[${sam.userId}, ${kit.userId}]::uuid[]) as u`);

    const attendance = await getStaffAttendance(owner, person());
    expect(attendance.clockIns).toHaveLength(1);
    expect(attendance.clockIns?.[0]?.minutes).toBe(450);
    expect(attendance.periods?.[0]).toMatchObject({ from, to, approvedMinutes: 450 });
    expect(attendance.upcoming).toHaveLength(1);
    expect(attendance.upcoming?.[0]).toMatchObject({ minutes: 450, position: { name: 'Counter' } });
    expect((await listStaffPositions(owner, sam.userId))?.map((row) => row.name)).toEqual([
      'Counter',
    ]);
    expect(await getPayPeriod(owner)).toEqual({ from, to, days: 7 });
    expect(today >= from).toBe(true);
    expect(await getStaffAccess(owner, sam.userId)).toMatchObject({
      roleKey: 'member',
      status: 'active',
      loginEmail: mail('files-sam'),
    });
    expect(await getStaffLeave(owner, person())).toMatchObject({
      requests: [],
      balances: { recorded: false },
    });
    expect(await listStaffPayslips(owner, samRecord)).toEqual([]);
    expect((await getEmployee(owner, samRecord))?.contracts).toEqual([]);
  });

  it('keeps each module’s own permission: managing staff alone does not open time or pay', async () => {
    const hrOnly: TenantContext = {
      ...owner,
      grants: new Map([...owner.grants].filter(([key]) => key.startsWith('employees.'))),
    };
    expect(await getStaffAttendance(hrOnly, person())).toEqual({
      periods: null,
      upcoming: null,
      clockIns: null,
      seesPay: false,
    });
    expect(await getStaffLeave(hrOnly, person())).toEqual({ requests: null, balances: null });
    expect(await listStaffPayslips(hrOnly, samRecord)).toBeNull();
    expect(await listStaffPositions(hrOnly, sam.userId)).toBeNull();
  });

  it('is closed to general staff, and empty from another business', async () => {
    await expectCode(() => getStaffAttendance(sam, person()), 'FORBIDDEN');
    await expectCode(() => getStaffLeave(kit, person()), 'FORBIDDEN');
    await expectCode(() => getStaffAccess(sam, sam.userId), 'FORBIDDEN');
    expect(await getStaffAccess(outsider, sam.userId)).toBeNull();
    expect(await getStaffAttendance(outsider, person())).toMatchObject({
      periods: [],
      upcoming: [],
      clockIns: [],
    });
  });

  it('follows the manager role’s own access', async () => {
    const allowed = manager.grants.has('employees.manage');
    if (allowed) expect(await listStaffDocuments(manager, samRecord)).not.toHaveLength(0);
    else await expectCode(() => listStaffDocuments(manager, samRecord), 'FORBIDDEN');
  });
});
