import 'server-only';

import { randomBytes } from 'node:crypto';

import { and, asc, count, eq } from 'drizzle-orm';

import { roles, teams, tenantMemberships, users } from '@/db/schema';
import { AppError } from '@/lib/errors';
import { linkEmployeeLogin } from '@/modules/hiring/staff-service';
import {
  absoluteFrontDoorUrl,
  absoluteLogoUrl,
  staffEmailSender,
} from '@/modules/settings/branding';
import { frontDoorBrandFor } from '@/modules/settings/public';
import { audit } from '@/server/audit';
import { hasPermission, requirePermission, type TenantContext } from '@/server/context';
import { withRls } from '@/server/db/with-rls';
import { isEmailConfigured, sendEmail } from '@/server/email';
import { renderEmail, type EmailSender } from '@/server/email-template';
import { serverEnv } from '@/server/env';
import { createSupabaseAdminClient } from '@/server/supabase/admin';
import { isPlatformOwnerEmail } from '@/server/platform';

import type { InviteMemberInput } from './schemas';
import { assertSeatAvailable, getSeatUsage, isSeatLimitError, seatsFullError } from './seats';

/**
 * A one-time link that signs its owner in and takes them to choose a password. It is issued by
 * the auth server, single-use and short-lived; we deliver it ourselves (ADR-023) instead of
 * using the auth server's built-in mailer.
 */
export async function createPasswordLink(email: string): Promise<string | null> {
  return (await issuePasswordLink(email))?.link ?? null;
}

async function issuePasswordLink(email: string): Promise<{ link: string; userId: string } | null> {
  const { data, error } = await createSupabaseAdminClient().auth.admin.generateLink({
    type: 'recovery',
    email,
  });
  const tokenHash = data?.properties?.hashed_token;
  const userId = data?.user?.id;
  if (error || !tokenHash || !userId) return null;
  const url = new URL('/auth/confirm', serverEnv().APP_URL);
  url.searchParams.set('token_hash', tokenHash);
  url.searchParams.set('type', 'recovery');
  return { link: url.toString(), userId };
}

async function emailPasswordLink(input: {
  to: string;
  link: string;
  heading: string;
  intro: string;
  reason: string;
  /** The business's look; Meroidea's own when the email is not tied to one business. */
  sender?: EmailSender;
  /** The business's own sign-in page, shown so the person knows where to come back to. */
  signInUrl?: string;
}): Promise<boolean> {
  const result = await sendEmail({
    to: input.to,
    subject: input.heading,
    ...renderEmail({
      sender: input.sender ?? { kind: 'platform' },
      preheader: 'Choose your password with this one-time link.',
      heading: input.heading,
      blocks: [
        { type: 'paragraph', text: input.intro },
        { type: 'button', label: 'Choose your password', url: input.link },
        ...(input.signInUrl
          ? [
              {
                type: 'details' as const,
                rows: [{ label: 'After that, sign in at', value: input.signInUrl }],
              },
            ]
          : []),
        {
          type: 'note',
          text: 'This link works once and expires soon. If you were not expecting it, you can ignore this email: nothing changes until the link is used.',
        },
      ],
      reason: input.reason,
    }),
  });
  return result.sent;
}

type Db = Parameters<Parameters<typeof withRls>[1]>[0];

/**
 * The team everyone in a business belongs to unless placed elsewhere: the one made when the
 * business was created (ADR-048). Being in it is what puts a person inside a Manager's `team`
 * scope, so the work a Manager assigns them stays visible to that Manager.
 */
export async function businessTeamId(
  tx: Pick<Db, 'select'>,
  tenantId: string,
): Promise<string | null> {
  const [team] = await tx
    .select({ id: teams.id })
    .from(teams)
    .where(eq(teams.tenantId, tenantId))
    .orderBy(asc(teams.createdAt), asc(teams.id))
    .limit(1);
  return team?.id ?? null;
}

/**
 * What happened to a password link. The link itself comes back only when it could not be
 * emailed, so the admin can pass it on (ADR-031). Once it has gone to the person's inbox, handing
 * it to the admin too would let them sign in as that person.
 */
export type LinkDelivery = { emailed: true } | { emailed: false; link: string };

const delivery = (emailed: boolean, link: string): LinkDelivery =>
  emailed ? { emailed: true } : { emailed: false, link };

/**
 * Adds someone to the business with a login and a role, and gives them a link to set their own
 * password. Nobody ever knows or chooses another person's password.
 */
export async function inviteMember(
  ctx: TenantContext,
  input: InviteMemberInput,
): Promise<LinkDelivery & { userId: string }> {
  requirePermission(ctx, 'users.manage');
  if (input.employeeId && !hasPermission(ctx, 'employees.manage')) {
    throw new AppError('FORBIDDEN', 'You do not have access to that.');
  }
  const email = input.email.toLowerCase();
  if (isPlatformOwnerEmail(email)) {
    throw new AppError('CONFLICT', 'That email address can’t be given a login here.', {
      email: ['Use a different address'],
    });
  }
  const [role] = await withRls(ctx, (tx) =>
    tx
      .select({ id: roles.id, key: roles.key })
      .from(roles)
      .where(and(eq(roles.tenantId, ctx.tenantId), eq(roles.id, input.roleId)))
      .limit(1),
  );
  if (!role) throw new AppError('VALIDATION', 'Choose a role.', { roleId: ['Choose a role'] });
  if (role.key === 'owner' && ctx.roleKey !== 'owner') {
    throw new AppError('FORBIDDEN', 'Only an Admin can add another Admin.', {
      roleId: ['Choose another role'],
    });
  }

  await assertSeatAvailable(ctx);

  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    // Never used: the person chooses their own through the link.
    password: randomBytes(24).toString('base64url'),
    email_confirm: true,
    user_metadata: { full_name: input.fullName },
  });
  if (error || !data.user) {
    throw new AppError('CONFLICT', 'That email address already has a login.', {
      email: ['This email already has a login'],
    });
  }
  const userId = data.user.id;

  try {
    await withRls(ctx, async (tx) => {
      const [membership] = await tx
        .insert(tenantMemberships)
        .values({
          tenantId: ctx.tenantId,
          userId,
          roleId: role.id,
          teamId: await businessTeamId(tx, ctx.tenantId),
          status: 'active',
          invitedBy: ctx.userId,
        })
        .returning({ id: tenantMemberships.id });
      if (!membership) throw new AppError('INTERNAL', 'Could not add that person.');
      await audit(tx, ctx, {
        action: 'permission_change',
        entityType: 'membership',
        entityId: membership.id,
        context: { invited: true, roleId: role.id },
      });
    });
    if (input.employeeId) {
      await linkEmployeeLogin(ctx, { employeeId: input.employeeId, userId });
    }
  } catch (cause) {
    // Don't leave a login behind for someone who was never added.
    await supabase.auth.admin.deleteUser(userId);
    // Someone else took the last seat between the check above and this insert.
    if (isSeatLimitError(cause)) throw seatsFullError((await getSeatUsage(ctx)).limit);
    throw cause;
  }

  const link = await createPasswordLink(email);
  if (!link)
    throw new AppError(
      'INTERNAL',
      'They were added, but a sign-in link could not be made. Send one from the team list.',
    );
  const emailed = await emailPasswordLink({
    to: email,
    link,
    heading: `You have been added to ${ctx.tenant.name}`,
    intro: `Hi ${input.fullName}, ${ctx.tenant.name} has given you a login to its workspace, where the team works together. Choose a password to get started.`,
    reason: `You received this because an admin of ${ctx.tenant.name} added this email address to its workspace.`,
    sender: await staffEmailSender(ctx),
    signInUrl: absoluteFrontDoorUrl(ctx.tenant.slug),
  });
  return { userId, ...delivery(emailed, link) };
}

async function memberEmail(ctx: TenantContext, userId: string) {
  const [member] = await withRls(ctx, (tx) =>
    tx
      .select({
        id: tenantMemberships.id,
        email: users.email,
        fullName: users.fullName,
        roleId: tenantMemberships.roleId,
        roleKey: roles.key,
        status: tenantMemberships.status,
        isSupport: tenantMemberships.isSupport,
      })
      .from(tenantMemberships)
      .innerJoin(users, eq(users.id, tenantMemberships.userId))
      .innerJoin(
        roles,
        and(eq(roles.tenantId, tenantMemberships.tenantId), eq(roles.id, tenantMemberships.roleId)),
      )
      .where(
        and(eq(tenantMemberships.tenantId, ctx.tenantId), eq(tenantMemberships.userId, userId)),
      )
      .limit(1),
  );
  // Someone outside this business is "not found", never "forbidden".
  if (!member || member.isSupport) throw new AppError('NOT_FOUND', 'That person was not found.');
  return member;
}

/**
 * A fresh link for one of the business's own people to choose a new password.
 *
 * The link signs its holder in, and it comes back to the sender when it could not be emailed
 * (ADR-031). So only an Admin may send one to an Admin, and only an Admin is ever handed one:
 * otherwise `users.manage` alone would be a way into a more powerful login (ADR-143).
 */
export async function sendPasswordLink(ctx: TenantContext, userId: string): Promise<LinkDelivery> {
  requirePermission(ctx, 'users.manage');
  const member = await memberEmail(ctx, userId);
  const isAdmin = ctx.roleKey === 'owner';
  if (member.roleKey === 'owner' && !isAdmin) {
    throw new AppError('FORBIDDEN', 'Only an Admin can send a password link to an Admin.');
  }
  // The link signs in whichever login owns the address, so it is made for the member's own
  // confirmed login email, never the profile copy in public.users (ADR-059).
  const { data: login } = await createSupabaseAdminClient().auth.admin.getUserById(userId);
  const email = login.user?.email;
  if (!email) throw new AppError('NOT_FOUND', 'That person was not found.');
  // A platform owner's login opens every business: they reset their own password, nobody else.
  if (isPlatformOwnerEmail(email) && userId !== ctx.userId) {
    throw new AppError('FORBIDDEN', 'This person resets their own password from the sign-in page.');
  }
  const link = await createPasswordLink(email);
  if (!link) throw new AppError('INTERNAL', 'A sign-in link could not be made. Try again.');
  const emailed = await emailPasswordLink({
    to: email,
    link,
    heading: `Choose a new password for ${ctx.tenant.name}`,
    intro: `Hi ${member.fullName}, an admin of ${ctx.tenant.name} sent you a link to choose a new password.`,
    reason: `You received this because an admin of ${ctx.tenant.name} asked for it to be sent.`,
    sender: await staffEmailSender(ctx),
    signInUrl: absoluteFrontDoorUrl(ctx.tenant.slug),
  });
  await withRls(ctx, (tx) =>
    audit(tx, ctx, {
      action: 'permission_change',
      entityType: 'membership',
      entityId: member.id,
      context: { passwordLinkSent: true },
    }),
  );
  if (!emailed && userId !== ctx.userId && !isAdmin) {
    throw new AppError(
      'INTERNAL',
      'The email could not be sent. Try again, or ask an Admin to send the link.',
    );
  }
  return delivery(emailed, link);
}

/**
 * For someone who lost their phone: turns their second step off, so their password lets them in
 * and they can set it up again (ADR-144). Only an Admin can, never for themselves or a platform
 * owner, and the person is told by email in case nobody asked them.
 */
export async function resetTwoStep(ctx: TenantContext, userId: string): Promise<{ id: string }> {
  requirePermission(ctx, 'users.manage');
  if (ctx.roleKey !== 'owner') {
    throw new AppError('FORBIDDEN', 'Only an Admin can reset someone’s two-step sign-in.');
  }
  if (userId === ctx.userId) {
    throw new AppError('CONFLICT', 'Change your own two-step sign-in in Profile and password.');
  }
  const member = await memberEmail(ctx, userId);
  const admin = createSupabaseAdminClient();
  const { data: login } = await admin.auth.admin.getUserById(userId);
  const email = login.user?.email;
  if (!email) throw new AppError('NOT_FOUND', 'That person was not found.');
  if (isPlatformOwnerEmail(email)) {
    throw new AppError('FORBIDDEN', 'This person looks after their own two-step sign-in.');
  }
  for (const factor of login.user?.factors ?? []) {
    const { error } = await admin.auth.admin.mfa.deleteFactor({ id: factor.id, userId });
    if (error) throw new AppError('INTERNAL', 'It could not be reset. Try again.');
  }
  await withRls(ctx, (tx) =>
    audit(tx, ctx, {
      action: 'permission_change',
      entityType: 'membership',
      entityId: member.id,
      context: { twoStep: 'reset' },
    }),
  );
  await sendEmail({
    to: email,
    subject: 'Your two-step sign-in was turned off',
    ...renderEmail({
      sender: await staffEmailSender(ctx),
      preheader: 'You can now sign in with your password only.',
      heading: 'Your two-step sign-in was turned off',
      blocks: [
        {
          type: 'paragraph',
          text: `Hi ${member.fullName}, an admin of ${ctx.tenant.name} turned it off, so you can sign in with your password only. Turn it on again in Settings, under Profile and password.`,
        },
        {
          type: 'note',
          text: 'If you did not ask for this, change your password and tell your admin.',
        },
      ],
      reason: `You received this because your login at ${ctx.tenant.name} changed.`,
    }),
  });
  return { id: member.id };
}

/** Deactivating keeps the person's records and history but stops them signing in to this business. */
export async function setMemberStatus(
  ctx: TenantContext,
  input: { userId: string; status: 'active' | 'deactivated' },
): Promise<{ id: string }> {
  requirePermission(ctx, 'users.manage');
  if (input.userId === ctx.userId) {
    throw new AppError('CONFLICT', 'You cannot deactivate your own login.');
  }
  const member = await memberEmail(ctx, input.userId);
  if (member.status === input.status) return { id: member.id };

  if (input.status === 'active') await assertSeatAvailable(ctx);

  return withRls(ctx, async (tx) => {
    if (input.status === 'deactivated') {
      const [ownerRole] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(and(eq(roles.tenantId, ctx.tenantId), eq(roles.key, 'owner')))
        .limit(1);
      if (ownerRole && member.roleId === ownerRole.id && ctx.roleKey !== 'owner') {
        throw new AppError('FORBIDDEN', 'Only an Admin can switch off an Admin’s login.');
      }
      if (ownerRole && member.roleId === ownerRole.id) {
        const [owners] = await tx
          .select({ total: count() })
          .from(tenantMemberships)
          .where(
            and(
              eq(tenantMemberships.tenantId, ctx.tenantId),
              eq(tenantMemberships.roleId, ownerRole.id),
              eq(tenantMemberships.status, 'active'),
              eq(tenantMemberships.isSupport, false),
            ),
          );
        if ((owners?.total ?? 0) <= 1) {
          throw new AppError('CONFLICT', 'The workspace needs at least one active owner.');
        }
      }
    }
    try {
      await tx
        .update(tenantMemberships)
        .set({ status: input.status })
        .where(eq(tenantMemberships.id, member.id));
    } catch (cause) {
      if (isSeatLimitError(cause)) throw seatsFullError(null);
      throw cause;
    }
    await audit(tx, ctx, {
      action: 'permission_change',
      entityType: 'membership',
      entityId: member.id,
      changes: { status: [member.status, input.status] },
    });
    return { id: member.id };
  });
}

/**
 * "Forgot my password" from the sign-in page. Says nothing about whether the address has a
 * login: the answer is the same either way, and only the email (if any) differs.
 */
export async function requestPasswordReset(email: string, workspace?: string): Promise<void> {
  if (!isEmailConfigured()) return;
  const issued = await issuePasswordLink(email.toLowerCase());
  if (!issued) return;
  // Asked for at a business's own sign-in page by one of its people: the email looks like that
  // business and points back to its page. Anyone else gets Meroidea's plain email (ADR-113).
  const door = workspace ? await frontDoorBrandFor(workspace, issued.userId) : null;
  await emailPasswordLink({
    to: email.toLowerCase(),
    link: issued.link,
    heading: door ? `Choose a new password for ${door.name}` : 'Choose a new password',
    intro: door
      ? `Someone asked to reset the password you use for ${door.name}. If it was you, choose a new one below.`
      : 'Someone asked to reset the Meroidea password for this email address. If it was you, choose a new one below.',
    reason: 'You received this because a password reset was requested for this address.',
    ...(door && {
      sender: {
        kind: 'business' as const,
        name: door.name,
        color: door.color,
        logoUrl: absoluteLogoUrl(door.slug, door.logoVersion),
      },
      signInUrl: absoluteFrontDoorUrl(door.slug),
    }),
  });
}
