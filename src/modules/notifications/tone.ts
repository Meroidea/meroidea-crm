import type { NoticeTone } from '@/lib/notice-message';

/** Kinds that are not plain news. Late or lost work is an error card; work waiting is a warning. */
const TONES: Record<string, NoticeTone> = {
  handover_accepted: 'success',
  document_uploaded: 'success',
  pay_change_signed: 'success',
  pay_change_declined: 'warning',
  award_level_needed: 'warning',
  first_contact_overdue: 'error',
  acceptance_overdue: 'error',
  task_overdue: 'error',
  sla_breached: 'error',
  document_expired: 'error',
  document_overdue: 'error',
  staff_document_expired: 'error',
  my_document_expired: 'error',
  handover_received: 'warning',
  handover_rejected: 'warning',
  approval_requested: 'warning',
  lead_unassigned: 'warning',
  stale_lead: 'warning',
  stale_opportunity: 'warning',
  sla_at_risk: 'warning',
  document_expiring: 'warning',
  staff_document_expiring: 'warning',
  staff_document_uploaded: 'warning',
  my_document_expiring: 'warning',
};

/** Which card a notification uses. Answers that can go either way (`quote_decided`) stay neutral. */
export function noticeToneFor(type: string): NoticeTone {
  return TONES[type] ?? 'info';
}
