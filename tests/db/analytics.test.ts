import { randomBytes } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { POST } from '@/app/api/visits/route';
import { resolveRange } from '@/lib/analytics-range';
import { zonedDateTimeToInstant, zonedToday } from '@/lib/dates';
import { AppError } from '@/lib/errors';
import type { FeatureKey } from '@/lib/features';
import { getInsights, type Insights } from '@/modules/insights/queries';
import { getPlatformUsage } from '@/modules/platform/usage';
import { sweepWebsiteEvents } from '@/modules/website-analytics/collect';
import { getWebsiteAnalytics } from '@/modules/website-analytics/queries';
import type { TenantContext } from '@/server/context';
import { adminDb } from '@/server/db/admin';
import { withRls } from '@/server/db/with-rls';

import { addMember, contextFor, createWorkspace, destroyWorkspace } from '../support/workspaces';

/*
 * Analytics (ADR-149): the website counter keeps nothing about who, the console learns numbers and
 * nothing else about a business, and a business's own figures stop at its walls and at each
 * person's permissions.
 */

const stamp = `${Date.now()}-${randomBytes(3).toString('hex')}`;
const mail = (name: string) => `${name}-${stamp}@example.com`;
const platformOwner = {
  userId: '00000000-0000-4000-8000-000000000001',
  email: 'owner@example.com',
};
const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

let alpha: { tenantId: string; ownerId: string };
let beta: { tenantId: string; ownerId: string };
let managerId: string;
let staffId: string;
let owner: TenantContext;
let manager: TenantContext;
let staff: TenantContext;
let outsider: TenantContext;
let today: string;

const newAddress = () =>
  `2001:db8::${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}`;

function visit(
  body: Record<string, unknown> = {},
  headers: Record<string, string> = {},
): Promise<Response> {
  return POST(
    new Request('http://localhost/api/visits', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': CHROME,
        'x-real-ip': newAddress(),
        'sec-fetch-site': 'same-origin',
        ...headers,
      },
      body: JSON.stringify({
        kind: 'page_view',
        path: '/',
        visit: true,
        arrival: { utmSource: stamp },
        ...body,
      }),
    }),
  );
}

type EventRow = Record<string, unknown> & { source: string | null };
const events = async () =>
  (await adminDb().execute(
    sql`select * from website_events where source like ${`${stamp}%`} order by id`,
  )) as unknown as EventRow[];

beforeAll(async () => {
  alpha = await createWorkspace(`Analytics Alpha ${stamp}`, mail('an-alpha'));
  beta = await createWorkspace(`Analytics Beta ${stamp}`, mail('an-beta'));
  managerId = await addMember(alpha.tenantId, mail('an-manager'), 'Mina Manager', 'manager');
  staffId = await addMember(alpha.tenantId, mail('an-staff'), 'Sam Staff', 'member');
  owner = await contextFor(alpha.ownerId, alpha.tenantId);
  manager = await contextFor(managerId, alpha.tenantId);
  staff = await contextFor(staffId, alpha.tenantId);
  outsider = await contextFor(beta.ownerId, beta.tenantId);
  today = zonedToday(owner.tenant.timezone);
});

afterAll(async () => {
  await adminDb().execute(sql`delete from website_events where source like ${`${stamp}%`}`);
  await adminDb().execute(sql`delete from website_enquiries where source like ${`${stamp}%`}`);
  await destroyWorkspace(alpha.tenantId, [alpha.ownerId, managerId, staffId]);
  await destroyWorkspace(beta.tenantId, [beta.ownerId]);
});

describe('counting the website', () => {
  it('keeps where a visit came from, and nothing about who made it', async () => {
    const address = newAddress();
    const response = await visit({}, { 'x-real-ip': address, 'x-vercel-ip-country': 'AU' });
    expect(response.status).toBe(204);
    const [row, ...others] = await events();
    expect(others).toHaveLength(0);
    expect(Object.keys(row!).sort()).toEqual([
      'campaign',
      'channel',
      'country',
      'created_at',
      'device',
      'id',
      'is_visit',
      'kind',
      'path',
      'source',
    ]);
    expect(row).toMatchObject({ is_visit: true, device: 'computer', country: 'AU', path: '/' });
    expect(JSON.stringify(row)).not.toContain(address);
  });

  it('answers the same but counts nothing for programs, signed-in people, other sites and nonsense', async () => {
    const before = (await events()).length;
    const responses = await Promise.all([
      visit({}, { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' }),
      visit({}, { cookie: 'theme=x; sb-127-auth-token.0=base64-abc' }),
      visit({}, { 'sec-fetch-site': 'cross-site' }),
      visit({ path: '/dashboard' }),
      visit({ kind: 'purchase' }),
      visit({ arrival: { utmSource: stamp }, padding: 'x'.repeat(5_000) }),
    ]);
    expect(responses.map((response) => response.status)).toEqual(Array(6).fill(204));
    expect(await events()).toHaveLength(before);
  });

  it('never takes a step towards an enquiry for a visit', async () => {
    await visit({ kind: 'contact_seen', arrival: { utmSource: `${stamp}-step` } });
    const row = (await events()).find((event) => event.source === `${stamp}-step`);
    expect(row).toMatchObject({ kind: 'contact_seen', is_visit: false });
  });

  it('stops counting one sender that sends too much', async () => {
    const address = newAddress();
    const source = `${stamp}-flood`;
    for (let batch = 0; batch < 13; batch += 1) {
      await Promise.all(
        Array.from({ length: 10 }, () =>
          visit({ arrival: { utmSource: source } }, { 'x-real-ip': address }),
        ),
      );
    }
    expect((await events()).filter((event) => event.source === source)).toHaveLength(120);
  });

  it('is closed to business users and to the public API', async () => {
    await expect(
      withRls(owner, (tx) => tx.execute(sql`select id from website_events limit 1`)),
    ).rejects.toThrow();
    const [grants] = (await adminDb().execute(sql`
      select has_table_privilege('anon', 'website_events', 'select, insert') as anon,
             has_table_privilege('authenticated', 'website_events', 'select, insert') as member`)) as unknown as {
      anon: boolean;
      member: boolean;
    }[];
    expect(grants).toEqual({ anon: false, member: false });
  });

  it('puts visits and enquiries from one source together, and shows no false growth', async () => {
    const source = `${stamp}-news`;
    await visit({ arrival: { utmSource: source, utmCampaign: `${stamp} spring` } });
    await visit({ arrival: { utmSource: source, utmCampaign: `${stamp} spring` } });
    await adminDb().execute(sql`
      insert into website_enquiries (name, email, company, message, channel, source, campaign)
      values ('Alex', ${mail('alex')}, 'Harbour Cafe', 'Tell me more please', 'referral', ${source}, ${`${stamp} spring`})`);
    const range = resolveRange('7d', zonedToday('Australia/Sydney'));
    const data = await getWebsiteAnalytics(platformOwner, range);
    expect(data.sources.find((row) => row.source === source)).toEqual({
      channel: 'referral',
      source,
      visits: 2,
      enquiries: 1,
    });
    // Counting began inside this test, so there is no whole period before to set it against.
    if (data.since! > range.previous.from) {
      expect(data.previous).toBeNull();
      expect(data.previousVisits).toBeNull();
    }
  });

  it('removes counts older than 25 months and keeps the rest', async () => {
    const old = `${stamp}-old`;
    await adminDb().execute(sql`
      insert into website_events (kind, path, device, source, created_at) values
        ('page_view', '/', 'phone', ${old}, now() - interval '26 months'),
        ('page_view', '/', 'phone', ${`${old}-kept`}, now() - interval '24 months')`);
    await sweepWebsiteEvents();
    const left = (await events()).map((event) => event.source).filter((s) => s?.startsWith(old));
    expect(left).toEqual([`${old}-kept`]);
  });
});

describe('how much businesses use Meroidea', () => {
  const log = (
    tenantId: string,
    userId: string | null,
    entityType: string,
    options: { actor?: string; daysAgo?: number } = {},
  ) =>
    adminDb().execute(sql`
      insert into audit_logs (tenant_id, actor_user_id, actor_type, action, entity_type, created_at)
      values (${tenantId}, ${userId}, ${options.actor ?? 'user'}, 'update', ${entityType},
              now() - make_interval(days => ${options.daysAgo ?? 0}))`);

  it('counts a business’s own people, and not us, links or a support visit', async () => {
    const range = resolveRange('30d', zonedToday('Australia/Sydney'));
    const find = async () =>
      (await getPlatformUsage(platformOwner, range)).businesses.find(
        (business) => business.id === beta.tenantId,
      );
    // Setting a business up is written to its log too, but nobody has used it yet.
    expect(await find()).toMatchObject({ state: 'never', changes: 0, lastActive: null });

    await adminDb().execute(sql`
      insert into tenant_memberships (tenant_id, user_id, role_id, status, is_support)
      select ${beta.tenantId}, ${alpha.ownerId}, id, 'deactivated', true
      from roles where tenant_id = ${beta.tenantId} and key = 'owner'`);
    await log(beta.tenantId, alpha.ownerId, 'contact');
    await log(beta.tenantId, null, 'contact', { actor: 'system' });
    await log(beta.tenantId, beta.ownerId, 'tenant', { actor: 'platform' });
    expect(await find()).toMatchObject({ state: 'never', changes: 0 });

    await log(beta.tenantId, beta.ownerId, 'contact', { daysAgo: 20 });
    expect(await find()).toMatchObject({ state: 'quiet', changes: 1, activePeople: 1 });
    await log(beta.tenantId, beta.ownerId, 'roster');
    expect(await find()).toMatchObject({ state: 'active', changes: 2, activePeople: 1 });
  });

  it('gives numbers and dates only: no person and no record', async () => {
    const range = resolveRange('30d', zonedToday('Australia/Sydney'));
    const usage = await getPlatformUsage(platformOwner, range);
    const text = JSON.stringify(usage);
    for (const secret of [beta.ownerId, alpha.ownerId, managerId, '@example.com']) {
      expect(text).not.toContain(secret);
    }
    const roster = usage.features.find((feature) => feature.key === 'roster');
    expect(roster!.used).toBeGreaterThanOrEqual(1);
    expect(roster!.on).toBeGreaterThanOrEqual(roster!.used);
  });

  it('leaves out a business that is closed', async () => {
    await adminDb().execute(
      sql`update tenants set status = 'suspended' where id = ${beta.tenantId}`,
    );
    const usage = await getPlatformUsage(
      platformOwner,
      resolveRange('30d', zonedToday('Australia/Sydney')),
    );
    await adminDb().execute(sql`update tenants set status = 'active' where id = ${beta.tenantId}`);
    expect(usage.businesses.some((business) => business.id === beta.tenantId)).toBe(false);
  });
});

describe('a business’s own analytics', () => {
  const area = (insights: Insights, key: string) => insights.areas.find((item) => item.key === key);
  const tile = (insights: Insights, key: string, label: string) =>
    area(insights, key)?.tiles.find((item) => item.label === label);
  const all = (insights: Insights) => [
    ...insights.areas.map((item) => item.title),
    ...insights.empty,
  ];

  beforeAll(async () => {
    const db = adminDb();
    const currency = owner.tenant.currency;
    for (const [tenantId, userId, gross] of [
      [alpha.tenantId, alpha.ownerId, '100.10'],
      [beta.tenantId, beta.ownerId, '9999.00'],
    ] as const) {
      await db.execute(sql`
        insert into daily_sales (tenant_id, business_date, location, source, gross, currency, created_by, deleted_at)
        values (${tenantId}, ${today}::date, 'One', 'manual', ${gross}, ${currency}, ${userId}, null),
               (${tenantId}, ${today}::date, 'Two', 'manual', '0.20', ${currency}, ${userId}, null),
               (${tenantId}, ${today}::date, 'Removed', 'manual', '50.00', ${currency}, ${userId}, now()),
               (${tenantId}, ${today}::date, 'Abroad', 'manual', '70.00', 'XTS', ${userId}, null),
               (${tenantId}, ${today}::date - 7, 'One', 'manual', '50.15', ${currency}, ${userId}, null)`);
      await db.execute(sql`
        insert into contacts (tenant_id, first_name, owner_user_id)
        values (${tenantId}, 'Owned by the admin', ${userId})`);
    }
    await db.execute(sql`
      insert into contacts (tenant_id, first_name, owner_user_id)
      values (${alpha.tenantId}, 'Owned by the manager', ${managerId})`);
    // Half an hour past midnight in the business's day is still the day before in UTC.
    const from = zonedDateTimeToInstant(owner.tenant.timezone, today, '00:30');
    const start = from.toISOString();
    await db.execute(sql`
      insert into time_entries (tenant_id, user_id, clock_in, clock_out, break_minutes, source, status)
      values (${alpha.tenantId}, ${staffId}, ${start}::timestamptz, ${start}::timestamptz + interval '4 hours 30 minutes', 30, 'manual', 'pending'),
             (${alpha.tenantId}, ${managerId}, ${start}::timestamptz, ${start}::timestamptz + interval '9 hours', 0, 'manual', 'rejected')`);
  });

  const week = () => resolveRange('7d', today);

  it('adds up only its own records, in its own currency and days', async () => {
    const insights = await getInsights(owner, week());
    expect(tile(insights, 'takings', 'Takings')).toMatchObject({ value: 100.3, previous: 50.15 });
    expect(area(insights, 'takings')?.trend.days).toEqual([{ day: today, value: 100.3 }]);
    expect(tile(insights, 'hours', 'Hours worked')?.value).toBe(4);
    expect(area(insights, 'hours')?.trend.days).toEqual([{ day: today, value: 4 }]);
    expect(tile(insights, 'hours', 'People who worked')?.value).toBe(1);
    expect(tile(insights, 'hours', 'Takings per hour worked')?.value).toBeCloseTo(25.075);
    expect(tile(insights, 'contacts', 'Added')?.value).toBe(2);
  });

  it('never shows one business another’s figures', async () => {
    const insights = await getInsights(outsider, week());
    expect(tile(insights, 'takings', 'Takings')?.value).toBe(9999.2);
    expect(tile(insights, 'contacts', 'Added')?.value).toBe(1);
    expect(area(insights, 'hours')).toBeUndefined();
  });

  it('limits a manager to what their role sees, and says whose it is', async () => {
    const insights = await getInsights(manager, week());
    expect(tile(insights, 'contacts', 'Added')?.value).toBe(1);
    expect(area(insights, 'contacts')?.description).toMatch(/^Your team’s/);
    // Managers have no access to invoices, so the area is not even named as empty.
    expect(all(insights)).not.toContain('Invoices');
    expect(all(await getInsights(owner, week()))).toContain('Invoices');
  });

  it('is refused to staff', async () => {
    const error = await getInsights(staff, week()).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('FORBIDDEN');
  });

  it('drops an area when its feature is switched off', async () => {
    const without = async (off: FeatureKey) => {
      await adminDb().execute(
        sql`update tenants set features = array_remove(features, ${off}) where id = ${alpha.tenantId}`,
      );
      return getInsights(await contextFor(alpha.ownerId, alpha.tenantId), week());
    };
    expect(all(await without('daily_sales'))).not.toContain('Takings');
  });
});
