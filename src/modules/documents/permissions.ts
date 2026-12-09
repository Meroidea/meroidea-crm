import 'server-only';

import { hasPermission, type TenantContext } from '@/server/context';

import type { ChecklistPermissions } from './components/document-checklist';

/** What the checklist offers this person. Every action is checked again by its service. */
export function checklistPermissions(ctx: TenantContext): ChecklistPermissions {
  return {
    upload: hasPermission(ctx, 'documents.upload'),
    download: hasPermission(ctx, 'documents.download'),
    verify: hasPermission(ctx, 'documents.verify'),
    remove: hasPermission(ctx, 'documents.delete'),
  };
}
