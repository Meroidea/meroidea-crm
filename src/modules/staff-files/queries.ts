import 'server-only';

import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';

import { employeeAvailability, employeeDocuments, employeeNotes, users } from '@/db/schema';
import { zonedToday } from '@/lib/dates';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls, type Tx } from '@/server/db/with-rls';

import { staffDocumentState, WEEKDAYS, type StaffDocumentCategory } from './catalog';
import type { AvailabilityDay } from './schemas';

export type StaffDocumentRow = {
  id: string;
  category: StaffDocumentCategory;
  documentType: string;
  title: string;
  issuer: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  fileName: string | null;
  sizeBytes: number | null;
  replacesId: string | null;
  supersededAt: Date | null;
  checkedAt: Date | null;
  createdAt: Date;
  uploadedByName: string | null;
};

function readDocuments(tx: Tx, ctx: TenantContext, person: ReturnType<typeof sql>) {
  return tx
    .select({
      id: employeeDocuments.id,
      category: employeeDocuments.category,
      documentType: employeeDocuments.documentType,
      title: employeeDocuments.title,
      issuer: employeeDocuments.issuer,
      issuedOn: employeeDocuments.issuedOn,
      expiresOn: employeeDocuments.expiresOn,
      fileName: employeeDocuments.fileName,
      sizeBytes: employeeDocuments.sizeBytes,
      replacesId: employeeDocuments.replacesId,
      supersededAt: employeeDocuments.supersededAt,
      checkedAt: employeeDocuments.checkedAt,
      createdAt: employeeDocuments.createdAt,
      uploadedByName: users.fullName,
    })
    .from(employeeDocuments)
    .leftJoin(users, eq(users.id, employeeDocuments.uploadedBy))
    .where(
      and(
        eq(employeeDocuments.tenantId, ctx.tenantId),
        isNull(employeeDocuments.deletedAt),
        person,
      ),
    )
    .orderBy(desc(employeeDocuments.createdAt))
    .limit(500) as unknown as Promise<StaffDocumentRow[]>;
}

/** Everything on one person's file, newest first, including what has been replaced. */
export async function listStaffDocuments(
  ctx: TenantContext,
  employeeId: string,
): Promise<StaffDocumentRow[]> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, (tx) =>
    readDocuments(tx, ctx, sql`${employeeDocuments.employeeId} = ${employeeId}`),
  );
}

/**
 * The signed-in person's own documents, or null when they have no staff record here. "Other"
 * files are the admin's and are left out even for someone who could open them on the staff page.
 */
export async function listMyStaffDocuments(ctx: TenantContext): Promise<StaffDocumentRow[] | null> {
  if (!ctx.tenant.features.includes('staff')) return null;
  return withRls(ctx, async (tx) => {
    const mine = (await tx.execute(sql`select id from app.my_employee_ids() as id`)) as unknown as {
      id: string;
    }[];
    if (mine.length === 0) return null;
    return readDocuments(
      tx,
      ctx,
      sql`${employeeDocuments.employeeId} in (select app.my_employee_ids())
          and ${employeeDocuments.category} <> 'other'`,
    );
  });
}

export type StaffFileFlag = { expired: number; soon: number; toCheck: number };

/** Who has something expired, expiring or waiting to be checked, for the staff list. */
export async function listStaffFileFlags(ctx: TenantContext): Promise<Map<string, StaffFileFlag>> {
  const flags = new Map<string, StaffFileFlag>();
  if (!hasPermission(ctx, 'employees.manage')) return flags;
  const today = zonedToday(ctx.tenant.timezone);
  const rows = await withRls(ctx, (tx) =>
    tx
      .select({
        employeeId: employeeDocuments.employeeId,
        documentType: employeeDocuments.documentType,
        expiresOn: employeeDocuments.expiresOn,
        checkedAt: employeeDocuments.checkedAt,
        supersededAt: employeeDocuments.supersededAt,
      })
      .from(employeeDocuments)
      .where(
        and(
          eq(employeeDocuments.tenantId, ctx.tenantId),
          isNull(employeeDocuments.deletedAt),
          isNull(employeeDocuments.supersededAt),
          sql`(${employeeDocuments.checkedAt} is null
               or ${employeeDocuments.expiresOn} <= ${today}::date + 60)`,
        ),
      ),
  );
  for (const row of rows) {
    const flag = flags.get(row.employeeId) ?? { expired: 0, soon: 0, toCheck: 0 };
    const { kind } = staffDocumentState(row, today);
    if (kind === 'expired') flag.expired += 1;
    else if (kind === 'soon') flag.soon += 1;
    else if (kind === 'to_check') flag.toCheck += 1;
    flags.set(row.employeeId, flag);
  }
  return flags;
}

export type StaffNoteRow = {
  id: string;
  body: string;
  createdAt: Date;
  authorName: string | null;
};

export async function listStaffNotes(
  ctx: TenantContext,
  employeeId: string,
): Promise<StaffNoteRow[]> {
  requirePermission(ctx, 'employees.manage');
  return withRls(ctx, (tx) =>
    tx
      .select({
        id: employeeNotes.id,
        body: employeeNotes.body,
        createdAt: employeeNotes.createdAt,
        authorName: users.fullName,
      })
      .from(employeeNotes)
      .leftJoin(users, eq(users.id, employeeNotes.createdBy))
      .where(
        and(
          eq(employeeNotes.tenantId, ctx.tenantId),
          eq(employeeNotes.employeeId, employeeId),
          isNull(employeeNotes.deletedAt),
        ),
      )
      .orderBy(desc(employeeNotes.createdAt))
      .limit(200),
  );
}

/** All seven days, Monday first; a day nobody has filled in comes back as "unknown". */
export async function getAvailability(
  ctx: TenantContext,
  employeeId: string,
): Promise<AvailabilityDay[]> {
  requirePermission(ctx, 'employees.manage');
  const rows = await withRls(ctx, (tx) =>
    tx
      .select()
      .from(employeeAvailability)
      .where(
        and(
          eq(employeeAvailability.tenantId, ctx.tenantId),
          eq(employeeAvailability.employeeId, employeeId),
        ),
      )
      .orderBy(asc(employeeAvailability.weekday)),
  );
  return WEEKDAYS.map((_, index) => {
    const row = rows.find((day) => day.weekday === index + 1);
    return {
      weekday: index + 1,
      kind: (row?.kind ?? 'unknown') as AvailabilityDay['kind'],
      from: row?.fromTime?.slice(0, 5) ?? null,
      to: row?.toTime?.slice(0, 5) ?? null,
    };
  });
}
