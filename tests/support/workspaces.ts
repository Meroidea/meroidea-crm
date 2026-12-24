import { sql } from 'drizzle-orm';

import { FEATURE_KEYS } from '@/lib/features';
import { provisionTenant } from '@/modules/tenants/provision';
import { loadTenantContext, type TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

const supabase = createSupabaseAdminClient();

/**
 * A login for an adult who has already given their date of birth, as anyone past the age check
 * has (ADR-131). Pass null for someone who has not been asked yet.
 */
export async function createAuthUser(
  email: string,
  fullName: string,
  dateOfBirth: string | null = '1990-01-01',
): Promise<string> {
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password: 'correct-horse-staple-42',
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error || !data.user) throw error ?? new Error('no user created');
  if (dateOfBirth) await setBirthDate(data.user.id, dateOfBirth);
  return data.user.id;
}

/** Records or replaces the date of birth a test person gave. */
export async function setBirthDate(userId: string, dateOfBirth: string): Promise<void> {
  await adminDb().execute(sql`
    insert into user_birth_dates (user_id, date_of_birth) values (${userId}, ${dateOfBirth})
    on conflict (user_id) do update set date_of_birth = excluded.date_of_birth`);
}

export async function createWorkspace(company: string, ownerEmail: string) {
  const ownerId = await createAuthUser(ownerEmail, `${company} Owner`);
  // Test businesses get every feature unless a test is about switching them.
  const { tenantId } = await provisionTenant({
    userId: ownerId,
    companyName: company,
    features: [...FEATURE_KEYS],
  });
  return { tenantId, ownerId };
}

/** Adds an active member with a default role, optionally in a specific team. */
export async function addMember(
  tenantId: string,
  email: string,
  fullName: string,
  roleKey: 'manager' | 'member',
  teamId?: string,
): Promise<string> {
  const userId = await createAuthUser(email, fullName);
  await adminDb().execute(sql`
    insert into tenant_memberships (tenant_id, user_id, role_id, team_id, status)
    select ${tenantId}, ${userId}, r.id, ${teamId ?? null}, 'active'
    from roles r where r.tenant_id = ${tenantId} and r.key = ${roleKey}`);
  return userId;
}

export async function createTeam(tenantId: string, name: string, managerUserId: string | null) {
  const rows = (await adminDb().execute(sql`
    insert into teams (tenant_id, name, manager_user_id)
    values (${tenantId}, ${name}, ${managerUserId}) returning id`)) as unknown as { id: string }[];
  const id = rows[0]?.id;
  if (!id) throw new Error('no team created');
  return id;
}

export async function contextFor(userId: string, tenantId: string): Promise<TenantContext> {
  const ctx = await loadTenantContext({ sub: userId, role: 'authenticated' }, tenantId);
  if (!ctx) throw new Error('no context for that user');
  return ctx;
}

/** Removes a test workspace and its people, children first. */
export async function destroyWorkspace(tenantId: string, userIds: string[]): Promise<void> {
  const db = adminDb();
  // The report access log is permanent (ADR-120): its rows go only once the business is
  // suspended, as deleting a business does.
  await db.execute(sql`
    update tenants set status = 'suspended'
    where id = ${tenantId} and exists (select 1 from report_access_logs where tenant_id = ${tenantId})`);
  await db.execute(sql`delete from report_access_logs where tenant_id = ${tenantId}`);
  for (const table of [
    // Integrations (ADR-117) point at memberships, accounts, keys and endpoints.
    'calendar_feeds',
    'calendar_entries',
    'webhook_deliveries',
    'webhook_endpoints',
    'webhook_receipts',
    'daily_sales',
    'webhook_keys',
    'duplicate_dismissals',
    'email_mailboxes',
    // Automations (ADR-114) point at memberships; their runs at events.
    'automation_runs',
    'automation_events',
    'automation_actions',
    'automations',
    // Help article links point at tickets, conversations and contacts.
    'kb_article_views',
    'kb_article_links',
    'kb_article_feedback',
    'kb_articles',
    'kb_categories',
    'kb_portals',
    // Tickets point at conversations, contacts and policies, so they go first.
    'ticket_opportunities',
    'ticket_messages',
    'tickets',
    'sla_targets',
    'sla_policies',
    'business_hours',
    'social_canned_responses',
    'social_messages',
    'livechat_visitors',
    'email_sender_rules',
    // Drafts and signatures (ADR-091) point at inboxes and memberships.
    'email_drafts',
    'email_signatures',
    'social_conversations',
    'social_account_credentials',
    'social_message_templates',
    'social_accounts',
    'fbt_benefits',
    'tpar_exclusions',
    'tpar_payees',
    'workers_comp_declarations',
    'workers_comp_policies',
    'payroll_tax_people',
    'payroll_tax_returns',
    'payroll_tax_registrations',
    'payroll_tax_settings',
    'super_payment_items',
    'super_payments',
    'leave_transactions',
    'leave_settings',
    'bas_returns',
    'bas_settings',
    'ledger_lines',
    'ledger_entries',
    'ledger_bill_payment_allocations',
    'ledger_bill_payments',
    'ledger_bill_credits',
    'ledger_bill_lines',
    'ledger_bills',
    'ledger_settings',
    'ledger_accounts',
    'ledger_tax_codes',
    'invoice_payment_allocations',
    'invoice_payments',
    'invoice_credit_notes',
    'tenant_agreements',
    'concern_messages',
    'concerns',
    'customer_reviews',
    'review_links',
    'task_time_logs',
    'project_tasks',
    'projects',
    'applicant_notes',
    'job_applicants',
    'job_openings',
    'expense_claims',
    'time_entries',
    'leave_requests',
    'leave_types',
    // Signature requests point at library documents and memberships (ADR-094).
    'sign_request_events',
    'sign_request_fields',
    'sign_request_signers',
    'sign_requests',
    'library_document_editors',
    'library_document_versions',
    'library_documents',
    // Record documents point at contacts, opportunities, items and memberships (milestone 10);
    // stage gates at stages and document types (ADR-106).
    'pipeline_stage_documents',
    'documents',
    'document_request_items',
    'document_requests',
    'document_requirements',
    'document_types',
    'payslips',
    // Quotes point at the invoice raised from them; portal links at people (ADR-116).
    'quote_lines',
    'quotes',
    'portal_links',
    'invoice_lines',
    'invoices',
    // Stock items point at a supplier's price-list line (ADR-114), so they go first.
    'inventory_movements',
    'inventory_items',
    'inventory_categories',
    'purchase_order_lines',
    'purchase_orders',
    'supplier_items',
    'suppliers',
    'employee_payroll_details',
    'employee_award_rates',
    'employment_contracts',
    'employee_documents',
    'employee_notes',
    'employee_availability',
    'employees',
    'departments',
    'roster_shifts',
    'roster_team_members',
    'roster_teams',
    'public_holidays',
    'workforce_settings',
    'trading_hours',
    'rosters',
    'activities',
    'tasks',
    'sequence_enrollments',
    'sequences',
    'stage_approvals',
    'opportunity_contacts',
    'stage_history',
    'opportunity_items',
    'opportunities',
    'partners',
    'pipeline_stages',
    'pipelines',
    'lost_reasons',
    'contact_organizations',
    'contact_links',
    'lead_intake_events',
    'contacts',
    'import_batches',
    'web_forms',
    'organizations',
    'lead_statuses',
    'lead_reasons',
    'lead_sub_sources',
    'lead_sources',
    'custom_field_definitions',
    'routing_rules',
    'email_templates',
    'notifications',
    'audit_logs',
    'tenant_subscriptions',
    'tenant_memberships',
    'role_permissions',
    'roles',
    'teams',
  ]) {
    await db.execute(sql`delete from ${sql.identifier(table)} where tenant_id = ${tenantId}`);
  }
  await db.execute(sql`delete from helpdesk_forms where tenant_id = ${tenantId}`);
  await db.execute(sql`delete from tenants where id = ${tenantId}`);
  for (const userId of userIds) await supabase.auth.admin.deleteUser(userId);
}

/**
 * The one-time link from a delivery that could not be emailed. Tests have no email service, so
 * links are always handed over; with email set up they never are.
 */
export function handedOver(delivery: { emailed: true } | { emailed: false; link: string }): string {
  if (delivery.emailed) throw new Error('expected the link to be handed over');
  return delivery.link;
}
