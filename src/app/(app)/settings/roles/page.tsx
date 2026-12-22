import type { Metadata } from 'next';

import { PageHeader } from '@/components/data/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { permissionAvailable } from '@/lib/features';
import {
  ADMIN_ONLY_PERMISSIONS,
  isScoped,
  PERMISSION_KEYS,
  ROLE_TEMPLATES,
} from '@/lib/permissions/catalog';
import { permissionGroups } from '@/lib/permissions/labels';
import { RolesEditor } from '@/modules/crm-config/components/forms-and-roles';
import { getRolesWithGrants } from '@/modules/crm-config/queries';
import { requireSettingsSection } from '@/modules/settings/section-access';
import { settingsSection } from '@/modules/settings/sections';
import { requireTenantContext } from '@/server/context';

const SECTION = settingsSection('roles');
export const metadata: Metadata = { title: SECTION.title };

export default async function RolesPage() {
  const ctx = await requireTenantContext();
  requireSettingsSection(ctx, SECTION.key);
  const roles = await getRolesWithGrants(ctx);
  const adminOnly = new Set<string>(ADMIN_ONLY_PERMISSIONS);

  return (
    <>
      <PageHeader
        title={SECTION.title}
        description="Choose what each role can do, and whether it covers their own records, their team’s or everyone’s. Start from a template such as Sales rep or Read only, then adjust it."
      />
      <Card>
        <CardContent className="pt-6">
          <RolesEditor
            roles={roles}
            groups={permissionGroups(
              PERMISSION_KEYS.filter(
                (key) => permissionAvailable(key, ctx.tenant.features) && !adminOnly.has(key),
              ),
              isScoped,
            )}
            templates={ROLE_TEMPLATES.map((template) => ({
              ...template,
              grants: Object.fromEntries(
                Object.entries(template.grants).map(([key, value]) => [key, String(value)]),
              ),
            }))}
          />
        </CardContent>
      </Card>
    </>
  );
}
