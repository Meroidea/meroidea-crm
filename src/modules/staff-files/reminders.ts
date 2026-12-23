import 'server-only';

import { inArray, sql } from 'drizzle-orm';

import { employeeDocuments } from '@/db/schema';
import { formatCalendarDate } from '@/lib/format';
import { adminDb } from '@/server/db/admin';
import { sendEmail } from '@/server/email';
import { renderEmail } from '@/server/email-template';

import { staffDocumentType } from './catalog';

/**
 * Emails expiry reminders to staff who have no login, at the address on their staff record
 * (ADR-133). Everyone else gets a notification, which has its own email. Called only by the
 * reminder run, which chooses the business, so it uses the privileged client.
 *
 * The email names the kind of document and its date, never the title an admin typed, a number or
 * the file: there is no workspace for this person to open and look it up in.
 */
export async function emailStaffWithoutLogin(business: {
  id: string;
  name: string;
}): Promise<number> {
  const db = adminDb();
  const due = (await db.execute(
    sql`select id, email, first_name as "firstName", document_type as "documentType",
               expires_on::text as "expiresOn", stage
        from app.claim_staff_document_emails(${business.id}::uuid)`,
  )) as unknown as {
    id: string;
    email: string;
    firstName: string;
    documentType: string;
    expiresOn: string;
    stage: string;
  }[];
  const failed: string[] = [];
  for (const item of due) {
    const expired = item.stage === 'expired';
    const what = staffDocumentType(item.documentType).label;
    const heading = expired
      ? 'A document your employer holds has expired'
      : 'A document your employer holds expires soon';
    const intro = `Hi ${item.firstName}, the ${what.charAt(0).toLowerCase()}${what.slice(1)} ${business.name} has on file for you ${expired ? 'expired' : 'expires'} on ${formatCalendarDate(item.expiresOn)}.`;
    const result = await sendEmail({
      to: item.email,
      subject: heading,
      ...renderEmail({
        sender: { kind: 'platform' },
        preheader: intro,
        heading,
        blocks: [
          { type: 'paragraph', text: intro },
          {
            type: 'paragraph',
            text: `When you have the new one, give a copy to your manager at ${business.name}. If you have already done that, you can ignore this email.`,
          },
        ],
        reason: `You received this because ${business.name} keeps your staff record on Meroidea.`,
      }),
    }).catch(() => ({ sent: false as const, reason: 'failed' as const }));
    // Not set up is not a failure to retry: nothing would change on the next run.
    if (!result.sent && result.reason === 'failed') failed.push(item.id);
  }
  if (failed.length > 0) {
    await db
      .update(employeeDocuments)
      .set({ remindedStage: null })
      .where(inArray(employeeDocuments.id, failed));
  }
  return due.length - failed.length;
}
