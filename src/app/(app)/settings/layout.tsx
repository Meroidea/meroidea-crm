import type { ReactNode } from 'react';

import { SettingsFrame } from '@/modules/settings/components/settings-frame';
import { settingsMenu } from '@/modules/settings/section-access';
import { requireTenantContext } from '@/server/context';

export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const ctx = await requireTenantContext();
  const groups = settingsMenu(ctx).map((group) => ({
    key: group.key,
    title: group.title,
    sections: group.sections.map(({ key, href, title, description }) => ({
      key,
      href,
      title,
      description,
    })),
  }));
  return <SettingsFrame groups={groups}>{children}</SettingsFrame>;
}
