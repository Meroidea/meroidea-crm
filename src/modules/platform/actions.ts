'use server';

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';

import { isExpectedActionError, toActionError, type ActionResult } from '@/lib/errors';
import { reencryptPayrollDetails } from '@/modules/hiring/key-rotation';
import { reencryptSocialCredentials } from '@/modules/social/key-rotation';
import { ACTIVE_TENANT_COOKIE } from '@/server/context';
import { assertPlatformAdmin, type PlatformAdmin } from '@/server/platform';

import {
  businessIdentitySchema,
  clearBirthDateSchema,
  createBusinessSchema,
  deleteBusinessSchema,
  publishAgreementSchema,
  registerQuerySchema,
  setFeaturesSchema,
  setLocationSchema,
  setMinimumAgeSchema,
  setSeatLimitSchema,
  setStatusSchema,
  tenantIdSchema,
} from './schemas';
import { findOnRegister } from './register';
import * as platformService from './service';

/** Every platform action checks the caller is a platform owner before anything else. */
async function platformAction<T>(
  work: (admin: PlatformAdmin) => Promise<T>,
  { readOnly = false }: { readOnly?: boolean } = {},
): Promise<ActionResult<T>> {
  try {
    const data = await work(await assertPlatformAdmin());
    if (!readOnly) revalidatePath('/platform', 'layout');
    return { ok: true, data };
  } catch (error) {
    if (!isExpectedActionError(error)) {
      console.error('[platform] failed', {
        name: error instanceof Error ? error.name : typeof error,
      });
    }
    return { ok: false, error: toActionError(error) };
  }
}

export async function createBusinessAction(raw: unknown) {
  return platformAction((admin) =>
    platformService.createBusiness(admin, createBusinessSchema.parse(raw)),
  );
}

/** Looks a business up on the Australian Business Register (ADR-150). */
export async function findOnRegisterAction(raw: unknown) {
  return platformAction((admin) => findOnRegister(admin, registerQuerySchema.parse(raw).query), {
    readOnly: true,
  });
}

export async function setBusinessFeaturesAction(raw: unknown) {
  return platformAction((admin) =>
    platformService.setBusinessFeatures(admin, setFeaturesSchema.parse(raw)),
  );
}

export async function setBusinessStatusAction(raw: unknown) {
  return platformAction((admin) =>
    platformService.setBusinessStatus(admin, setStatusSchema.parse(raw)),
  );
}

/** Deletes a suspended business and everything it holds (ADR-056). */
export async function deleteBusinessAction(raw: unknown) {
  return platformAction((admin) =>
    platformService.deleteBusiness(admin, deleteBusinessSchema.parse(raw)),
  );
}

export async function setBusinessLocationAction(raw: unknown) {
  return platformAction((admin) =>
    platformService.setBusinessLocation(admin, setLocationSchema.parse(raw)),
  );
}

export async function setBusinessSeatLimitAction(raw: unknown) {
  return platformAction((admin) =>
    platformService.setBusinessSeatLimit(admin, setSeatLimitSchema.parse(raw)),
  );
}

export async function setBusinessMinimumAgeAction(raw: unknown) {
  return platformAction((admin) =>
    platformService.setBusinessMinimumAge(admin, setMinimumAgeSchema.parse(raw)),
  );
}

export async function clearBirthDateAction(raw: unknown) {
  return platformAction((admin) =>
    platformService.clearBirthDate(admin, clearBirthDateSchema.parse(raw)),
  );
}

export async function updateBusinessIdentityAction(raw: unknown) {
  return platformAction((admin) =>
    platformService.updateBusinessIdentity(admin, businessIdentitySchema.parse(raw)),
  );
}

export async function resendAgreementLinkAction(raw: unknown) {
  return platformAction((admin) =>
    platformService.resendAgreementLink(admin, tenantIdSchema.parse(raw).tenantId),
  );
}

export async function publishAgreementAction(raw: unknown) {
  return platformAction((admin) =>
    platformService.publishAgreement(admin, publishAgreementSchema.parse(raw)),
  );
}

/**
 * Moves every sealed value onto the current encryption key (ADR-040): staff payroll numbers and
 * social account tokens (ADR-064), which share the key.
 */
export async function reencryptPayrollDetailsAction() {
  return platformAction(async (admin) => {
    const payroll = await reencryptPayrollDetails(admin);
    const social = await reencryptSocialCredentials(admin);
    return {
      reencrypted: payroll.reencrypted + social.reencrypted,
      failed: payroll.failed + social.failed,
    };
  });
}

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  path: '/',
  secure: process.env.NODE_ENV === 'production',
} as const;

export async function startSupportAccessAction(raw: unknown) {
  return platformAction(async (admin) => {
    const { tenantId } = tenantIdSchema.parse(raw);
    await platformService.startSupportAccess(admin, tenantId);
    (await cookies()).set(ACTIVE_TENANT_COOKIE, tenantId, cookieOptions);
    return null;
  });
}

/** Leaves the business being supported and returns the owner to their own workspace. */
export async function endSupportAccessAction(raw: unknown) {
  return platformAction(async (admin) => {
    const { tenantId } = tenantIdSchema.parse(raw);
    await platformService.endSupportAccess(admin, tenantId);
    (await cookies()).delete(ACTIVE_TENANT_COOKIE);
    return null;
  });
}
