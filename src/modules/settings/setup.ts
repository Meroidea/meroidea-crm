import 'server-only';

import { getSeatUsage } from '@/modules/access/seats';
import { getTradingHours } from '@/modules/trading-hours/queries';
import { hasFeature, hasPermission, type TenantContext } from '@/server/context';

import { readBusinessDetails } from './business';
import { getWorkspaceBrand } from './branding';

export type SetupStep = {
  key: 'brand' | 'contact' | 'hours' | 'team';
  label: string;
  detail: string;
  href: string;
  done: boolean;
};

/**
 * The admin's setup checklist (ADR-113, milestone 5). Every step is worked out from the
 * business's own data, never ticked by hand, so it can't claim something that isn't done. Null
 * when the person can't change settings, when an admin hid it, or when every step is done.
 */
export async function getSetupChecklist(ctx: TenantContext): Promise<SetupStep[] | null> {
  if (!hasPermission(ctx, 'settings.manage') || ctx.isSupport) return null;
  const roster = hasFeature(ctx, 'roster');
  const [brand, seats, hours] = await Promise.all([
    getWorkspaceBrand(ctx),
    getSeatUsage(ctx),
    roster ? getTradingHours(ctx) : Promise.resolve([]),
  ]);
  if (brand.onboarding.checklistHiddenAt) return null;
  const business = readBusinessDetails(ctx.tenant.settings);

  const steps: SetupStep[] = [
    {
      key: 'brand',
      label: 'Add your logo and colour',
      detail: 'Your team sees them on their sign-in page, in the workspace and in emails.',
      href: '/settings#branding',
      done: brand.logoVersion !== null || brand.color !== null,
    },
    {
      key: 'contact',
      label: 'Fill in your contact details',
      detail: 'Your address and phone, printed on payslips and documents.',
      href: '/settings#contact-details',
      done: Boolean(business.address || business.phone),
    },
    ...(roster
      ? [
          {
            key: 'hours' as const,
            label: 'Set your trading hours',
            detail: 'Rosters are built to cover them.',
            href: '/settings#trading-hours',
            done: hours.some((day) => day.opensAt !== null),
          },
        ]
      : []),
    {
      key: 'team',
      label: 'Add your team',
      detail: 'Each person gets a link to choose their own password.',
      href: '/settings?tab=team',
      done: seats.used > 1,
    },
  ];
  return steps.every((step) => step.done) ? null : steps;
}
